// Throwaway probe for the research on what a run can recover. Never merged.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { defineSettings } from "@getpaseo/plugin";
import { defineAgentTool, type PluginHookContext, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";

type Paseo = PluginHookContext["paseo"];

const instance = randomUUID().slice(0, 4);
const home = process.env.PASEO_HOME ?? "/nonexistent";
const folder = path.join(home, "plugin-data", "deliverer");
const file = path.join(folder, "probe.jsonl");

function log(event: string, data: unknown = {}): void {
  mkdirSync(folder, { recursive: true });
  appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString().slice(11, 23), instance, event, data })}\n`);
}

const settings = defineSettings({
  id: "probe",
  scope: "host",
  version: 1,
  schema: z.object({ note: z.string().default("default") }),
});

// Who answered the agent's tool calls, and how often.
function replies(texts: string[]): Record<string, number> {
  const count: Record<string, number> = {};
  for (const [reply] of texts.join("\n").matchAll(/answered by \w+|Plugin [\w ]+: \w+/g))
    count[reply] = (count[reply] ?? 0) + 1;
  return count;
}

async function snapshot(paseo: Paseo, why: string): Promise<void> {
  const { config } = await paseo.config.get();
  log("config", { resumeOnStartup: config.resumeOnStartup, resumePrompt: config.resumePrompt });
  const agents = await paseo.agents.list();
  for (const { agent } of agents.entries) {
    const page = await paseo.agents.ref(agent.id).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
    log("agent", {
      why,
      title: agent.title,
      status: agent.status,
      activeTurn: agent.activeTurn,
      attention: agent.attentionReason,
      toolReplies: replies(page.entries.map(({ item }) => ("text" in item ? String(item.text) : ""))),
      lastError: agent.lastError,
      pendingPermissions: agent.pendingPermissions.length,
      labels: agent.labels,
      metadata: agent.metadata,
      lastTurn: page.entries.map(({ item, turnId, turnMetrics }) => ({
        turnId: turnId?.slice(0, 13),
        type: item.type,
        status: "status" in item ? item.status : undefined,
        text: "text" in item ? String(item.text).slice(0, 80) : undefined,
        turnMetrics,
      })),
    });
  }
  const workspaces = await paseo.workspaces.list();
  for (const workspace of workspaces.entries) log("workspace", { name: workspace.name, metadata: workspace.metadata });
}

const wait = defineAgentTool({
  name: "probe_wait",
  description: "Wait.",
  input: z.object({ ms: z.number(), obey: z.boolean().default(false) }),
  async execute({ ms, obey }, { agent, signal }) {
    log("tool started", { agent: agent.title });
    signal.addEventListener("abort", () => log("tool aborted", { agent: agent.title, reason: String(signal.reason) }));
    await sleep(ms, undefined, obey ? { signal } : {});
    log("tool finished", { agent: agent.title, aborted: signal.aborted });
    return { text: `answered by ${instance}` };
  },
});

const act = defineAgentTool({
  name: "probe_act",
  description: "Act.",
  input: z.object({ do: z.enum(["snapshot", "mark"]), why: z.string().default("asked") }),
  async execute({ do: action, why }, { agent, paseo }) {
    if (action === "snapshot") await snapshot(paseo, why);
    else {
      const { entries } = await paseo.agents.list();
      for (const { agent: each } of entries)
        await paseo.agents.ref(each.id).setMetadata({ "deliverer/run": { stage: "spec", by: instance } });
      if (agent.workspaceId) await paseo.workspaces.ref(agent.workspaceId).setMetadata({ "deliverer/run": "run-1" });
    }
    return { text: `ok from ${instance}` };
  },
});

export function probe(server: PluginServerContext): void {
  log("contribute", {
    context: Object.keys(server),
    paseoAtStart: "paseo" in server,
    cwd: process.cwd(),
    argv1: process.argv[1],
    ownDirectory: typeof import.meta.url === "string" ? import.meta.url : null,
    env: Object.keys(process.env).filter((name) => name.startsWith("PASEO")),
    mark: existsSync(path.join(folder, "mark")) ? readFileSync(path.join(folder, "mark"), "utf8") : null,
  });
  writeFileSync(path.join(folder, "mark"), `written by ${instance}`);
  void server
    .registerSettings(settings)
    .read()
    .then((state) => log("settings", state));

  const cli = process.env.PASEO_PROBE_CLI ?? readOptional(path.join(folder, "cli"));
  if (cli) void overCli(cli);

  for (const name of [
    "agent.create.after",
    "agent.close.after",
    "agent.archive.after",
    "agent.turn.before",
    "agent.turn.after",
    "agent.permission.before",
    "agent.permission.after",
  ] as const)
    server.addHook(name as "agent.turn.after", async (event) => {
      log(name, {
        agent: event.agent.title,
        parent: event.agent.parentAgentId !== null,
        metadata: event.agent.metadata,
        ...("turnId" in event && { turnId: event.turnId?.slice(0, 13) }),
        ...("outcome" in event && { outcome: event.outcome }),
        ...("resolution" in event && { resolution: event.resolution }),
      });
    });

  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    log("agent.open.before", { agent: request.title, reason: request.reason, purpose: request.purpose });
    const behavior = request.labels["probe/second"];
    if (request.reason === "resume" && (behavior === "queue" || behavior === "interrupt"))
      setTimeout(() => {
        void paseo.agents
          .ref(request.agentId)
          .send("Continue, says the plugin.", { activeTurnBehavior: behavior })
          .then(
            () => log("sent", { agent: request.title, behavior }),
            (error) => log("send failed", { agent: request.title, error: String(error) }),
          );
      }, 1500);
    // Holds back Paseo's own recovery of this agent.
    if (request.reason === "resume" && request.labels["probe/block"] === "true")
      throw new Error("held back by the plugin");
    if (request.labels["probe"] !== "true") return;
    return { ...request, tools: [...request.tools, wait, act] };
  });
}

function readOptional(name: string): string | undefined {
  return existsSync(name) ? readFileSync(name, "utf8").trim() : undefined;
}

// The way round a missing SDK handle at start: the CLI of this very Paseo, which finds the daemon through its home.
async function overCli(cli: string): Promise<void> {
  if (!home.includes(".paseo-dev")) return;
  for (let attempt = 1; attempt <= 40; attempt++) {
    const answer = await new Promise<string>((resolve) =>
      execFile(
        process.execPath,
        [cli, "ls", "--json"],
        { env: { PATH: process.env.PATH, HOME: process.env.HOME, PASEO_HOME: home } },
        (error, stdout) => resolve(error ? "" : stdout),
      ),
    );
    if (answer) {
      const agents = JSON.parse(answer) as { name?: string; status?: string }[];
      log("over the CLI", { attempt, agents: agents.map(({ name, status }) => [name, status]) });
      return;
    }
    await sleep(250);
  }
  log("over the CLI", "no answer");
}
