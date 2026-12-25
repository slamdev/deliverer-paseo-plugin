// Stands in for Claude, without a model: an ACP agent that takes its prompt literally. A line `tools` lists the tools
// Paseo offers it, and a line `<tool> <JSON input>` calls one. For the stop probe, `say <text>` answers, `wait <ms>` is a
// step that a cancel ends, and `hang <ms>` is one that ignores it. `ask` asks for a permission.
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { agent, methods, ndJsonStream, PROTOCOL_VERSION, type McpServer } from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const sessions = new Map<string, McpServer[]>();
const turns = new Map<string, AbortController>();

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => reject(new Error("cancelled")));
  });
}

// Paseo serves its own tools and the plugins' through one MCP server, and its token there tells it which agent calls.
async function connect(servers: McpServer[]): Promise<Client> {
  const paseo = servers.find((server) => server.name === "paseo");
  if (!paseo || !("type" in paseo) || paseo.type !== "http") throw new Error("Paseo offers no tools");
  const headers = Object.fromEntries(paseo.headers.map(({ name, value }) => [name, value]));
  const client = new Client({ name: "fake-agent", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(paseo.url), { requestInit: { headers } }));
  return client;
}

agent({ name: "fake-agent" })
  .onRequest(methods.agent.initialize, () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } },
  }))
  .onRequest(methods.agent.session.new, ({ params }) => {
    const sessionId = randomUUID();
    sessions.set(sessionId, params.mcpServers);
    return { sessionId };
  })
  // Paseo reopens an agent this way after the plugin reloads.
  .onRequest(methods.agent.session.load, ({ params }) => {
    sessions.set(params.sessionId, params.mcpServers);
    return {};
  })
  .onNotification(methods.agent.session.cancel, ({ params }) => turns.get(params.sessionId)?.abort())
  .onRequest(methods.agent.session.prompt, async ({ params: { sessionId, prompt }, client: paseo }) => {
    const say = (text: string) =>
      paseo.notify(methods.client.session.update, {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${text}\n` } },
      });
    const turn = new AbortController();
    turns.set(sessionId, turn);
    const lines = prompt.flatMap((block) => (block.type === "text" ? block.text.split("\n") : []));
    const tools = await connect(sessions.get(sessionId) ?? []);
    try {
      for (const line of lines.map((text) => text.trim()).filter(Boolean)) {
        if (line === "tools") {
          const offered = await tools.listTools();
          await say(offered.tools.map(({ name }) => name).join("\n"));
          continue;
        }
        if (line === "ask") {
          const { outcome } = await paseo.request(methods.client.session.requestPermission, {
            sessionId,
            toolCall: { toolCallId: randomUUID(), title: "Made-up command" },
            options: [{ optionId: "yes", name: "Yes", kind: "allow_once" }],
          });
          await say(`answer: ${outcome.outcome}`);
          turn.signal.throwIfAborted();
          continue;
        }
        const [, step, argument = ""] = /^(say|wait|hang) (.*)$/.exec(line) ?? [];
        if (step === "say") {
          await say(argument);
          continue;
        }
        if (step) {
          await wait(Number(argument), step === "wait" ? turn.signal : undefined);
          await say(`${line} ended`);
          continue;
        }
        const [, name, input] = /^(\w+) (\{.*\})$/.exec(line) ?? [];
        if (!name || !input) throw new Error(`Neither "tools" nor "<tool> <JSON input>": ${line}`);
        const toolCallId = randomUUID();
        await paseo.notify(methods.client.session.update, {
          sessionId,
          update: { sessionUpdate: "tool_call", toolCallId, title: name, status: "in_progress" },
        });
        const call = { name, arguments: JSON.parse(input) as Record<string, unknown> };
        const result = await tools.callTool(call, undefined, { signal: turn.signal });
        await paseo.notify(methods.client.session.update, {
          sessionId,
          update: { sessionUpdate: "tool_call_update", toolCallId, status: "completed" },
        });
        await say(JSON.stringify(result.structuredContent ?? result.content));
      }
      return { stopReason: "end_turn" };
    } catch (error) {
      if (turn.signal.aborted) return { stopReason: "cancelled" };
      throw error;
    } finally {
      await tools.close();
    }
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
