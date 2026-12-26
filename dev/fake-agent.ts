// Stands in for Claude, without a model: an ACP agent that plays the script its project holds, or else takes its prompt
// literally.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import {
  agent,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  RequestError,
  type AgentContext,
  type McpServer,
  type SessionConfigOption,
} from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { findScriptFolder, findSteps, Results, type Step } from "./fake-script.ts";

interface Session {
  cwd: string;
  mcpServers: McpServer[];
  model: string;
  turn?: AbortController;
}

interface Turn {
  sessionId: string;
  cwd: string;
  folder: string | undefined;
  tools: Client;
  paseo: AgentContext;
  stop: AbortSignal;
}

// Paseo joins messages that arrive while an agent is busy into one prompt, each with this marker at its end.
const MESSAGE_END = /(?<=\n<paseo-message [^>]*\/>)\n+/;
const MODELS = [
  { value: "large", name: "Large" },
  { value: "small", name: "Small" },
];
const MODES = [
  { id: "default", name: "Default" },
  { id: "auto", name: "Auto" },
];

const sessions = new Map<string, Session>();

// Paseo serves its own tools and the plugins' through one MCP server, and its token there tells it which agent calls.
async function connect(servers: McpServer[]): Promise<Client> {
  const paseo = servers.find((server) => server.name === "paseo");
  if (!paseo || !("type" in paseo) || paseo.type !== "http") throw new Error("Paseo offers no tools");
  const headers = Object.fromEntries(paseo.headers.map(({ name, value }) => [name, value]));
  const client = new Client({ name: "fake-agent", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(paseo.url), { requestInit: { headers } }));
  return client;
}

function configOptions({ model }: Session): SessionConfigOption[] {
  return [{ type: "select", id: "model", name: "Model", category: "model", currentValue: model, options: MODELS }];
}

function open(sessionId: string, { cwd, mcpServers }: Pick<Session, "cwd" | "mcpServers">) {
  const session = { cwd, mcpServers, model: "large" };
  sessions.set(sessionId, session);
  return { modes: { currentModeId: "default", availableModes: MODES }, configOptions: configOptions(session) };
}

function find(sessionId: string): Session {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`No session ${sessionId}`);
  return session;
}

function say({ paseo, sessionId }: Turn, text: string): Promise<void> {
  return paseo.notify(methods.client.session.update, {
    sessionId,
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${text}\n` } },
  });
}

async function callTool({ tools, stop }: Turn, name: string, input: Record<string, unknown> = {}): Promise<unknown> {
  const { structuredContent, content } = await tools.callTool({ name, arguments: input }, undefined, { signal: stop });
  return structuredContent ?? content;
}

function runShell({ cwd, stop }: Turn, command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // Its own process group, so that a cancelled turn also ends what the command started.
    const child = spawn("sh", ["-c", command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const kill = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // It has just ended by itself.
      }
    };
    let output = "";
    let errors = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (errors += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      stop.removeEventListener("abort", kill);
      if (code === 0) resolve(output.trim());
      else reject(new RequestError(-32000, `"${command}" ended with ${code}: ${errors.trim() || output.trim()}`));
    });
    stop.addEventListener("abort", kill);
  });
}

async function askPermission({ paseo, sessionId, stop }: Turn, title: string): Promise<string> {
  const { outcome } = await paseo.request(methods.client.session.requestPermission, {
    sessionId,
    toolCall: { toolCallId: randomUUID(), title, kind: "other", status: "pending" },
    options: [
      { optionId: "allowed", name: "Allow", kind: "allow_once" },
      { optionId: "denied", name: "Deny", kind: "reject_once" },
    ],
  });
  if (outcome.outcome === "selected") return outcome.optionId;
  // Paseo answers so just before it cancels the turn, and the steps after this one must not run in between.
  find(sessionId).turn?.abort();
  stop.throwIfAborted();
  return outcome.outcome;
}

async function waitFor({ folder, stop }: Turn, name: string): Promise<void> {
  const file = path.join(folder ?? "", "go", name);
  while (!existsSync(file)) await sleep(100, undefined, { signal: stop });
}

// Resolves to what the step can save.
async function play(turn: Turn, step: Step): Promise<unknown> {
  if ("tools" in step) {
    const offered = await turn.tools.listTools();
    return say(turn, offered.tools.map(({ name }) => name).join("\n"));
  }
  if ("say" in step) return say(turn, step.say);
  if ("wait" in step) return waitFor(turn, step.wait);
  if ("fail" in step) throw new RequestError(-32000, step.fail);
  if ("tool" in step) return callTool(turn, step.tool, step.input);
  if ("shell" in step) return runShell(turn, step.shell);
  if ("permission" in step) return askPermission(turn, step.permission);
  throw new Error(`Not a step: ${JSON.stringify(step)}`);
}

agent({ name: "fake-agent" })
  .onRequest(methods.agent.initialize, () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } },
  }))
  .onRequest(methods.agent.session.new, ({ params }) => {
    const sessionId = randomUUID();
    return { sessionId, ...open(sessionId, params) };
  })
  // Paseo reopens an agent this way after the plugin reloads.
  .onRequest(methods.agent.session.load, ({ params }) => open(params.sessionId, params))
  .onRequest(methods.agent.session.setMode, () => ({}))
  .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
    const session = find(params.sessionId);
    session.model = String(params.value);
    return { configOptions: configOptions(session) };
  })
  .onNotification(methods.agent.session.cancel, ({ params }) => find(params.sessionId).turn?.abort())
  .onRequest(methods.agent.session.prompt, async ({ params: { sessionId, prompt }, client: paseo, signal }) => {
    const session = find(sessionId);
    session.turn = new AbortController();
    // The request's own signal ends a wait whose Paseo is gone.
    const stop = AbortSignal.any([session.turn.signal, signal]);
    const messages = prompt.flatMap((block) => (block.type === "text" ? block.text.split(MESSAGE_END) : []));
    const folder = await findScriptFolder(session.cwd);
    const results = new Results(folder, sessionId);
    const tools = await connect(session.mcpServers);
    const turn = { sessionId, cwd: session.cwd, folder, tools, paseo, stop };
    try {
      for (const message of messages) {
        for (const step of findSteps(folder, message)) {
          stop.throwIfAborted();
          const result = await play(turn, results.fillIn(step));
          if (result) await say(turn, typeof result === "string" ? result : JSON.stringify(result));
          if ("save" in step && step.save) results.save(step.save, result);
        }
      }
      return { stopReason: "end_turn" };
    } catch (error) {
      if (stop.aborted) return { stopReason: "cancelled" };
      throw error;
    } finally {
      await tools.close();
    }
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
