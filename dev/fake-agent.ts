// Stands in for Claude, without a model: an ACP agent that plays the script its project holds, or else takes its prompt
// literally.
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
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
import { findScriptFolder, playPrompt, playStep, type Step, type Turn } from "./fake-script.ts";

interface Session {
  cwd: string;
  mcpServers: McpServer[];
  model: string;
  turn?: AbortController;
}

interface AcpTurn extends Turn {
  paseo: AgentContext;
}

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

async function askPermission({ paseo, sessionId, stop }: AcpTurn, title: string): Promise<string> {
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

async function play(turn: AcpTurn, step: Step): Promise<unknown> {
  if ("tools" in step) {
    const offered = await turn.tools.listTools();
    return turn.say(offered.tools.map(({ name }) => name).join("\n"));
  }
  if ("fail" in step) throw new RequestError(-32000, step.fail);
  if ("permission" in step) return askPermission(turn, step.permission);
  return playStep(turn, step);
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
    const say = (text: string) =>
      paseo.notify(methods.client.session.update, {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${text}\n` } },
      });
    const folder = await findScriptFolder(session.cwd);
    const tools = await connect(session.mcpServers);
    const turn = { sessionId, cwd: session.cwd, folder, tools, paseo, stop, say };
    try {
      for (const block of prompt) {
        if (block.type === "text") await playPrompt(turn, block.text, (step) => play(turn, step));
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
