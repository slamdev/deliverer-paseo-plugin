// Gives an agent labelled `probe=true` tools that stop another agent from plugin code, one tool call per way.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { defineAgentTool, type AgentToolContext, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";

const run = promisify(execFile);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Paseo = AgentToolContext["paseo"];

// `cancel` is on the handle from 0.22.5-nightly.20261225.1 on; the 0.22.4 types lack it.
type Handle = ReturnType<Paseo["agents"]["ref"]> & { cancel?: () => Promise<void> };

const ways: Record<string, (handle: Handle) => Promise<unknown>> = {
  async cancel(handle) {
    if (!handle.cancel) throw new Error("this SDK's agent handle has no cancel()");
    await handle.cancel();
  },
  reload: (handle) => handle.reload(),
  archive: (handle) => handle.archive(),
  interrupt_send: (handle) => handle.send("say replaced", { activeTurnBehavior: "interrupt" }),
  // A second session of the plugin's own, next to the one Paseo gave it. PASEO_HOME is the throwaway's.
  async own_client(handle) {
    const config = JSON.parse(readFileSync(path.join(process.env.PASEO_HOME!, "config.json"), "utf8")) as {
      daemon: { listen: string };
    };
    const client = new DaemonClient({
      url: `ws://${config.daemon.listen}/ws`,
      clientId: "stop-probe-own-client",
      clientType: "cli",
      reconnect: { enabled: false },
    });
    try {
      await client.connect();
      await client.cancelAgent(handle.id);
    } finally {
      await client.close();
    }
  },
  // The repository's wrapper around `paseo stop`, so the probe cannot reach another Paseo.
  async cli(handle) {
    const { stdout } = await run(process.execPath, [devScript, "cli", "stop", handle.id, "--json"]);
    return stdout.trim();
  },
};

// Paseo starts a plugin in the throwaway's state folder, two levels below the worktree.
const devScript = path.resolve(process.cwd(), "../../dev/paseo.ts");
const events: string[] = [];
const started = Date.now();
const log = (text: string) => events.push(`${((Date.now() - started) / 1000).toFixed(1)}s ${text}`);

async function look(handle: Handle) {
  const found = await handle.refresh();
  const queue = await handle.queue.list().catch((error: Error) => ({ held: error.message, items: [] }));
  const timeline = await handle.timeline.refetch().catch((error: Error) => ({ error: error.message }));
  const entries = "entries" in timeline ? timeline.entries : [];
  return {
    status: found?.agent?.status ?? null,
    archived: Boolean(found?.agent?.archivedAt),
    lastError: found?.agent?.lastError ?? null,
    pendingPermissions: found?.agent?.pendingPermissions?.length ?? 0,
    queue: { held: queue.held, texts: queue.items.map(({ text }) => text) },
    timeline: entries.map(({ item }) => {
      const { type, text, name, status } = item as { type: string; text?: string; name?: string; status?: string };
      return [type, name, status, text?.trim().slice(0, 300)].filter(Boolean).join(" | ");
    }),
  };
}

const json = (value: unknown) => ({ text: JSON.stringify(value) });

export default function contribute(server: PluginServerContext) {
  const tools = [
    defineAgentTool({
      name: "probe_stop",
      description: "Stop an agent in the given way.",
      input: z.object({ agentId: z.string(), how: z.string() }),
      async execute({ agentId, how }, { paseo }) {
        const handle = paseo.agents.ref(agentId) as Handle;
        const before = (await handle.refresh())?.agent?.status;
        log(`probe_stop ${how} on ${agentId.slice(0, 8)}`);
        const start = Date.now();
        let error: string | null = null;
        let result: unknown = null;
        try {
          result = await ways[how]!(handle);
        } catch (caught) {
          error = caught instanceof Error ? caught.message : String(caught);
        }
        const ms = Date.now() - start;
        const after = await look(handle);
        const shown = typeof result === "string" ? result : null;
        return json({ how, before, ms, error, result: shown, after });
      },
    }),
    defineAgentTool({
      name: "probe_look",
      description: "Report an agent's state.",
      input: z.object({ agentId: z.string() }),
      async execute({ agentId }, { paseo }) {
        return json(await look(paseo.agents.ref(agentId) as Handle));
      },
    }),
    defineAgentTool({
      name: "probe_queue",
      description: "Queue a message behind an agent's running turn.",
      input: z.object({ agentId: z.string(), text: z.string() }),
      async execute({ agentId, text }, { paseo }) {
        await paseo.agents.ref(agentId).send(text, { activeTurnBehavior: "queue" });
        return json("queued");
      },
    }),
    defineAgentTool({
      name: "probe_slow",
      description: "Take a while, and note whether the call is aborted.",
      input: z.object({ ms: z.number() }),
      async execute({ ms }, { agent, signal }) {
        signal.addEventListener("abort", () => log(`probe_slow of ${agent.id.slice(0, 8)} aborted`));
        await sleep(ms);
        log(`probe_slow of ${agent.id.slice(0, 8)} ran to its end, aborted=${signal.aborted}`);
        return json("slow done");
      },
    }),
    defineAgentTool({
      name: "probe_events",
      description: "The hooks seen so far, and which PASEO_ variables the plugin process has.",
      input: z.object({}),
      execute: () => json({ events, env: Object.keys(process.env).filter((name) => name.startsWith("PASEO_")) }),
    }),
  ];
  server.addHook("agent.open.before", async ({ request }) => {
    log(`open.before reason=${request.reason}`);
    if (request.labels.probe !== "true") return;
    return { ...request, tools: [...request.tools, ...tools] };
  });
  server.addHook(
    "agent.turn.before",
    async ({ agent }) => void log(`turn.before ${agent.id.slice(0, 8)} ${agent.title}`),
  );
  server.addHook(
    "agent.turn.after",
    async ({ agent, outcome }) =>
      void log(`turn.after ${agent.id.slice(0, 8)} ${agent.title} ${JSON.stringify(outcome)}`),
  );
  return () => {};
}
