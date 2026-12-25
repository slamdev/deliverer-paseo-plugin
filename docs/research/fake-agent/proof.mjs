// Runs the released Paseo daemon in a throwaway home and proves the fake agent against it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const here = import.meta.dirname;
const cli = path.join(path.dirname(createRequire(import.meta.url).resolve("@getpaseo/cli/package.json")), "dist/index.js");
const root = mkdtempSync(path.join(tmpdir(), "fake-agent-proof-"));
const paseoHome = path.join(root, "paseo");
const work = path.join(root, "work");
const log = path.join(root, "reports.jsonl");
for (const dir of [paseoHome, work, path.join(root, "home")]) mkdirSync(dir);

const port = await new Promise((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

// Agents on this machine run inside a Paseo daemon, whose PASEO_* variables would redirect the CLI to it.
const env = {
  PATH: process.env.PATH,
  HOME: path.join(root, "home"),
  FAKE_AGENT_SCRIPT: path.join(here, "scenario.mjs"),
  FAKE_AGENT_MODELS: "default,second",
  PROOF_LOG: log,
  PROOF_NODE: process.execPath,
  PROOF_AGENT: path.join(here, "fake-agent.mjs"),
};
const builtins = ["claude", "codex", "copilot", "opencode", "pi", "omp"];
writeFileSync(
  path.join(paseoHome, "config.json"),
  JSON.stringify({
    version: 1,
    daemon: { listen: `127.0.0.1:${port}`, relay: { enabled: false } },
    features: { dictation: { enabled: false }, voiceMode: { enabled: false } },
    pluginsEnabled: true,
    agents: {
      providers: {
        ...Object.fromEntries(builtins.map((id) => [id, { enabled: false }])),
        "fake-by-config": {
          extends: "acp",
          label: "Fake agent (config.json)",
          command: [process.execPath, env.PROOF_AGENT],
        },
      },
    },
  }),
);

const paseo = (...args) =>
  execFileSync(process.execPath, [cli, ...args, "--home", paseoHome], { env, cwd: work, encoding: "utf8", timeout: 60_000 });
const json = (...args) => JSON.parse(paseo(...args, "--json"));
const reports = () => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
const until = async (probe) => {
  for (let i = 0; i < 100; i++) {
    const value = await probe();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out: ${probe}`);
};

let daemon;
async function start(extraEnv = {}) {
  daemon = spawn(process.execPath, [cli, "daemon", "run", "--home", paseoHome], { env: { ...env, ...extraEnv }, cwd: work, stdio: "ignore" });
  await until(() => fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false));
}
async function stop() {
  const exited = new Promise((resolve) => daemon.once("exit", resolve));
  daemon.kill("SIGTERM");
  await exited;
}

try {
  await start();
  paseo("plugin", "install", path.join(here, "plugin"));
  console.log("providers:", json("provider", "ls").map((p) => `${p.provider}=${p.status}`).join(" "));

  const parents = {};
  for (const provider of ["fake-by-config", "fake-by-plugin"]) {
    const run = json("run", "--provider", `${provider}/default`, "--wait-timeout", "30s", `Be the parent provider=${provider}/second`);
    const parentId = (parents[provider] = run.agentId);
    const mine = () => reports().filter((r) => r.agent.provider === provider);
    const [parent, child] = await until(() => {
      const all = mine();
      const p = all.find((r) => r.agent.id === parentId);
      const c = all.find((r) => r.agent.id !== parentId);
      return p && c && [p, c];
    });
    const { child: created, invalidRejected, tools } = JSON.parse(parent.artifact);
    assert.equal(child.artifact, "child on second");
    assert.equal(child.agent.id, created.agentId);
    assert.equal(child.agent.workspaceId, parent.agent.workspaceId);
    assert.equal(json("inspect", created.agentId).ParentAgentId, parentId);
    assert.equal(invalidRejected, true);
    assert.equal(mine().length, 2);
    console.log(`${provider}: parent ${parentId} and child ${created.agentId} each called report_result; ${tools} tools visible`);
    console.log(paseo("logs", parentId).trim().replace(/^/gm, "  | "));

    const status = () => json("inspect", parentId).Status;
    paseo("send", parentId, "HANG", "--no-wait");
    await until(() => status() === "running");
    paseo("stop", parentId);
    await until(() => status() === "idle");
    paseo("send", parentId, "CRASH", "--no-wait");
    await until(() => status() === "error");
    console.log(`${provider}: a hanging turn was stopped, a throwing script put the agent in error`);
  }

  await stop();
  await start({ PASEO_NODE_ENV: "development" });
  for (const [provider, id] of Object.entries(parents)) {
    paseo("send", id, "AFTER RESTART");
    await until(() => reports().some((r) => r.artifact === "after restart" && r.agent.id === id));
    console.log(`${provider}: resumed after a daemon restart`);
  }
  console.log("providers with PASEO_NODE_ENV=development:", json("provider", "ls").map((p) => p.provider).join(" "));
  console.log("PASS");
} catch (error) {
  console.error(error.stdout ?? "", error);
  console.error(`Kept ${root}`);
  process.exitCode = 1;
} finally {
  if (daemon?.exitCode === null) await stop();
  if (!process.exitCode) rmSync(root, { recursive: true, force: true });
}
