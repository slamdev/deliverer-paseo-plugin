// Throwaway probe for "Running, waiting or failed". Never merged.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";

export function probe(server: PluginServerContext): void {
  const started = Date.now();
  const at = (name: string) => path.join(server.dataDir, name);
  const log = (event: string, data: unknown = {}) =>
    appendFileSync(at("probe.jsonl"), `${JSON.stringify({ ms: Date.now() - started, event, data })}\n`);
  const turns: Record<string, string | null> = existsSync(at("turns.json"))
    ? (JSON.parse(readFileSync(at("turns.json"), "utf8")) as Record<string, string | null>)
    : {};
  const saveTurns = () => writeFileSync(at("turns.json"), JSON.stringify(turns));
  log("START", { openTurns: Object.values(turns) });

  const seen = new Map<string, string>();
  const poll = async (first = false) => {
    const { entries } = await server.paseo.agents.list({ filter: { includeBackground: true } });
    for (const { agent } of entries) {
      const state = JSON.stringify({
        status: agent.status,
        waitingOn: agent.waitingOn,
        attention: agent.attentionReason,
        permissions: agent.pendingPermissions.length,
        lastError: agent.lastError,
        archived: agent.archivedAt ? true : undefined,
      });
      if (seen.get(agent.id) !== state) log(`${first ? "FIRST LIST" : "state"} ${agent.title}`, JSON.parse(state));
      seen.set(agent.id, state);
    }
  };
  // A hidden agent, as stage agents are: the CLI has no option for one.
  const spawn = async () => {
    if (!existsSync(at("spawn.json"))) return;
    const wanted = JSON.parse(readFileSync(at("spawn.json"), "utf8")) as {
      workspace: string;
      agents: { title: string; prompt: string }[];
    };
    rmSync(at("spawn.json"));
    for (const { title, prompt } of wanted.agents) {
      const agent = await server.paseo.workspaces
        .ref(wanted.workspace)
        .agents.create({ config: { provider: "fake/default" }, title, prompt, background: true });
      log(`created hidden ${title}`, { id: agent.id });
    }
  };
  const begin = async () => {
    const { config } = await server.paseo.config.get();
    log("config", { resumeOnStartup: config.resumeOnStartup });
    await poll(true);
    if (existsSync(at("continue")) && !config.resumeOnStartup)
      for (const [id, title] of Object.entries({ ...turns }))
        await server.paseo.agents
          .ref(id)
          .send("Continue, says the plugin.")
          .then(
            () => log(`sent to ${title}`),
            (error) => log(`send failed ${title}`, String(error)),
          );
  };
  void begin().catch((error) => log("begin failed", String(error)));
  const spawner = setInterval(() => void spawn().catch((error) => log("spawn failed", String(error))), 300);
  spawner.unref();
  const timer = setInterval(() => void poll().catch((error) => log("poll failed", String(error))), 300);
  timer.unref();

  for (const name of [
    "agent.turn.before",
    "agent.turn.after",
    "agent.close.after",
    "agent.archive.after",
    "agent.permission.after",
  ] as const)
    server.addHook(name as "agent.turn.after", async (event) => {
      if (name === "agent.turn.before") turns[event.agent.id] = event.agent.title;
      if (name === "agent.turn.after") delete turns[event.agent.id];
      saveTurns();
      log(`hook ${name} ${event.agent.title}`, {
        ...("outcome" in event && { outcome: event.outcome }),
        ...("resolution" in event && { resolution: event.resolution }),
      });
    });
  server.addHook("workspace.archive.after", async ({ workspace }) =>
    log("hook workspace.archive.after", workspace.name),
  );
  server.addHook("agent.message.before", async ({ request }) => {
    log(`hook agent.message.before ${request.agent.title}`, {
      source: request.source,
      text: request.text.slice(0, 60),
    });
  });
}
