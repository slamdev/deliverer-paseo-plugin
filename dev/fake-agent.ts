// Stands in for Claude, without a model: an ACP agent that takes its prompt literally. A line `tools` lists the tools
// Paseo offers it, and a line `<tool> <JSON input>` calls one.
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { setTimeout as sleepFor } from "node:timers/promises";
import {
  agent,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  RequestError,
  type McpServer,
} from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const sessions = new Map<string, McpServer[]>();
const cancels = new Map<string, AbortController>();

// Paseo serves its own tools and the plugins' through one MCP server, and its token there tells it which agent calls.
async function connect(servers: McpServer[]): Promise<Client> {
  const paseo = servers.find((server) => server.name === "paseo");
  if (!paseo || !("type" in paseo) || paseo.type !== "http")
    throw new Error("Paseo offers no tools");
  const headers = Object.fromEntries(
    paseo.headers.map(({ name, value }) => [name, value]),
  );
  const client = new Client({ name: "fake-agent", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(paseo.url), {
      requestInit: { headers },
    }),
  );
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
  .onNotification(methods.agent.session.cancel, ({ params }) =>
    cancels.get(params.sessionId)?.abort(),
  )
  .onRequest(
    methods.agent.session.prompt,
    async ({ params: { sessionId, prompt }, client: paseo }) => {
      const say = (text: string) =>
        paseo.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: `${text}\n` },
          },
        });
      const cancel = new AbortController();
      cancels.set(sessionId, cancel);
      const pause = (ms: number) =>
        sleepFor(ms, undefined, { signal: cancel.signal });
      const lines = prompt.flatMap((block) =>
        block.type === "text" ? block.text.split("\n") : [],
      );
      const tools = await connect(sessions.get(sessionId) ?? []);
      try {
        for (const line of lines.map((text) => text.trim()).filter(Boolean)) {
          if (line === "tools") {
            const offered = await tools.listTools();
            await say(offered.tools.map(({ name }) => name).join("\n"));
            continue;
          }
          const sleep = /^sleep (\d+)$/.exec(line);
          if (sleep) {
            await say(`sleeping ${sleep[1]}`);
            await pause(Number(sleep[1]));
            await say("woke up");
            continue;
          }
          if (line.startsWith("fail "))
            throw new RequestError(-32000, line.slice(5));
          if (line === "ask") {
            await say("asking");
            const answer = await paseo.request(
              methods.client.session.requestPermission,
              {
                sessionId,
                toolCall: {
                  toolCallId: randomUUID(),
                  title: "Which colour?",
                  kind: "other",
                  status: "pending",
                },
                options: [
                  { optionId: "yes", name: "Yes", kind: "allow_once" },
                  { optionId: "no", name: "No", kind: "reject_once" },
                ],
              },
            );
            await say(`answer ${JSON.stringify(answer)}`);
            continue;
          }
          const [, name, input] = /^(\w+) (\{.*\})$/.exec(line) ?? [];
          // A resume prompt is no script line. Taking a while shows what a second prompt does to that turn.
          if (!name || !input) {
            await say(`heard: ${line}`);
            await pause(700);
            await say(`done with: ${line}`);
            continue;
          }
          const result = await tools.callTool({
            name,
            arguments: JSON.parse(input) as Record<string, unknown>,
          });
          await say(JSON.stringify(result.content));
        }
        return { stopReason: "end_turn" };
      } catch (error) {
        if (cancel.signal.aborted) return { stopReason: "cancelled" };
        throw error;
      } finally {
        await tools.close();
      }
    },
  )
  .connect(
    ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
  );
