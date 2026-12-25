// PROTOTYPE, throwaway: one Paseo per worktree. See `node dev/paseo.mjs` for the commands.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const state = path.join(root, ".paseo-dev");
const home = path.join(state, "paseo-home");
const file = path.join(state, "state.json");
const shots = path.join(state, "shots");
const bin = (name) => path.join(root, "node_modules/.bin", name);
const pluginId = JSON.parse(readFileSync(path.join(root, "paseo-plugin.json"), "utf8")).id;
const IDLE_MS = Number(process.env.PASEO_DEV_IDLE_MS ?? 60 * 60_000);

// Only these variables pass: agents run inside the live daemon, whose PASEO_* would point the CLI at it.
const env = {
  PATH: process.env.PATH,
  HOME: path.join(state, "user-home"),
  LANG: process.env.LANG ?? "C.UTF-8",
  PASEO_HOME: home,
};
const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const running = () => { const s = read(); return s && alive(s.keeper) ? s : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const paseo = (args, opts = {}) => spawnSync(bin("paseo"), [...args, "--home", home], { env, cwd: root, encoding: "utf8", ...opts });
const healthy = (url) => fetch(`${url}/api/health`).then((r) => r.ok, () => false);
const freePort = (host) => new Promise((resolve) => {
  const server = createServer().listen(0, host, () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const need = () => running() ?? (console.error("No Paseo runs for this worktree. Start it: node dev/paseo.mjs up"), process.exit(1));

function pluginStatus() {
  const [plugin] = JSON.parse(paseo(["plugin", "ls", pluginId, "--json"]).stdout || "[]");
  return plugin;
}
function report(s) {
  const plugin = pluginStatus();
  console.log(`url      ${s.url}`);
  console.log(`plugin   ${pluginId}: ${plugin?.status}${plugin?.error ? `\n${plugin.error}` : ""}`);
  console.log(`home     ${home}`);
  console.log(`stops    after ${IDLE_MS / 60_000} min without a command, or when the worktree is deleted`);
  return plugin?.status === "running";
}

const commands = {
  async up() {
    let s = running();
    if (!s) {
      // A killed keeper leaves its daemon running; Paseo's own pid file still finds it.
      if (existsSync(home)) paseo(["daemon", "stop"]);
      rmSync(state, { recursive: true, force: true });
      for (const dir of [home, env.HOME, shots]) mkdirSync(dir, { recursive: true });
      const url = `http://127.0.0.1:${await freePort("127.0.0.1")}`;
      writeFileSync(path.join(home, "config.json"), JSON.stringify({
        version: 1,
        daemon: { listen: url.slice(7), relay: { enabled: false } },
        features: { webUi: { enabled: true }, dictation: { enabled: false }, voiceMode: { enabled: false } },
        pluginsEnabled: true,
        agents: { providers: Object.fromEntries(["claude", "codex", "copilot", "opencode", "pi", "omp"].map((id) => [id, { enabled: false }])) },
      }, null, 2));
      // Chrome refuses its own sandbox when run as root, which agents on the workstation are.
      writeFileSync(path.join(state, "browser.json"), JSON.stringify({
        browser: { browserName: "chromium", launchOptions: { channel: "chrome", chromiumSandbox: process.getuid() !== 0 }, contextOptions: { viewport: { width: 1440, height: 900 } } },
        outputDir: shots,
      }));
      const log = openSync(path.join(state, "keeper.log"), "a");
      const keeper = spawn(process.execPath, [import.meta.filename, "_keeper"], { env: { ...env, PASEO_DEV_IDLE_MS: IDLE_MS }, cwd: "/", detached: true, stdio: ["ignore", log, log] });
      keeper.unref();
      s = { url, keeper: keeper.pid };
      writeFileSync(file, JSON.stringify(s));
      for (let i = 0; !(await healthy(url)); i++) {
        if (i > 150) { console.error(`Paseo did not start; see ${state}/keeper.log`); process.exit(1); }
        await sleep(200);
      }
      const install = paseo(["plugin", "install", root]);
      if (install.status) console.error(install.stderr || install.stdout);
      paseo(["workspace", "create", "--isolation", "local", "--path", root, "--title", "Worktree under test"]);
    }
    process.exitCode = report(s) ? 0 : 1;
  },
  reload() {
    const s = need();
    const r = paseo(["plugin", "reload", pluginId]);
    if (r.status) console.error(r.stderr || r.stdout);
    process.exitCode = report(s) && !r.status ? 0 : 1;
  },
  logs() { need(); paseo(["plugin", "logs", pluginId], { stdio: "inherit" }); },
  status() { report(need()); },
  // Any paseo command, aimed at this worktree's daemon and never at the live one.
  cli(...args) { need(); process.exitCode = paseo(args, { stdio: "inherit" }).status; },
  // Any playwright-cli command, on this worktree's own headless Chrome.
  browser(...args) {
    const s = need();
    if (args[0] === "open" && !args[1]?.startsWith("http")) args.splice(1, 0, `${s.url}${args[1]?.startsWith("/") ? args.splice(1, 1)[0] : "/"}`);
    if (args[0] === "open") args.push(`--config=${path.join(state, "browser.json")}`);
    const r = spawnSync(bin("playwright-cli"), args, { env: { ...env, PLAYWRIGHT_CLI_SESSION: "dev" }, cwd: root, stdio: "inherit" });
    process.exitCode = r.status;
  },
  // Reopens this Paseo on the tailnet behind a one-off password, so the human can look at it.
  async share() {
    let s = need();
    const ip = execFileSync("tailscale", ["ip", "-4"], { encoding: "utf8" }).trim();
    const config = JSON.parse(readFileSync(path.join(home, "config.json"), "utf8"));
    const url = `http://${ip}:${await freePort(ip)}`;
    config.daemon.listen = url.slice(7);
    writeFileSync(path.join(home, "config.json"), JSON.stringify(config, null, 2));
    const password = randomBytes(9).toString("base64url");
    process.kill(s.keeper, "SIGTERM");
    while (alive(s.keeper)) await sleep(100);
    const log = openSync(path.join(state, "keeper.log"), "a");
    const keeper = spawn(process.execPath, [import.meta.filename, "_keeper"], { env: { ...env, PASEO_DEV_IDLE_MS: IDLE_MS, PASEO_PASSWORD: password }, cwd: "/", detached: true, stdio: ["ignore", log, log] });
    keeper.unref();
    writeFileSync(file, JSON.stringify({ url, keeper: keeper.pid }));
    while (!(await healthy(url))) await sleep(200);
    console.log(`connect  tcp://${url.slice(7)}?password=${password}`);
    report({ url });
  },
  async down() {
    const s = running();
    if (s) {
      spawnSync(bin("playwright-cli"), ["-s=dev", "close"], { env, cwd: root, stdio: "ignore" });
      process.kill(s.keeper, "SIGTERM");
      while (alive(s.keeper)) await sleep(100);
    }
    rmSync(state, { recursive: true, force: true });
    console.log("stopped and deleted");
  },
  // Parent of the daemon: outlives the agent's shell, and stops the daemon once nobody can want it.
  async _keeper() {
    const daemon = spawn(bin("paseo"), ["daemon", "run", "--home", home], { env: { ...env, ...(process.env.PASEO_PASSWORD && { PASEO_PASSWORD: process.env.PASEO_PASSWORD }) }, cwd: root, stdio: "inherit" });
    let stopping = false;
    const stop = (why) => { if (!stopping) { stopping = true; console.log(`keeper: stopping, ${why}`); if (existsSync(bin("playwright-cli")) && why !== "asked to") spawnSync(bin("playwright-cli"), ["-s=dev", "close"], { env, cwd: root }); daemon.kill("SIGTERM"); setTimeout(() => daemon.kill("SIGKILL"), 10_000).unref(); } };
    process.on("SIGTERM", () => stop("asked to"));
    daemon.on("exit", (code) => { console.log(`keeper: daemon exited ${code}`); process.exit(0); });
    setInterval(() => {
      if (!existsSync(file)) return stop("worktree is gone");
      if (Date.now() - statSync(file).mtimeMs > IDLE_MS) stop("idle");
    }, 2000);
  },
};

const [name, ...args] = process.argv.slice(2);
if (!commands[name]) {
  console.log("up | reload | logs | status | cli <paseo args> | browser <playwright-cli args> | down");
  process.exit(name ? 1 : 0);
}
if (name !== "_keeper" && existsSync(file)) utimesSync(file, new Date(), new Date());
await commands[name](...args);
