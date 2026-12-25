// Stands in for Claude, without a model: an ACP agent that takes its prompt literally. A line `tools` lists the tools
// Paseo offers it, and a line `<tool> <JSON input>` calls one.
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { agent, methods, ndJsonStream, PROTOCOL_VERSION, type McpServer } from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const sessions = new Map<string, McpServer[]>();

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
  .onRequest(methods.agent.session.prompt, async ({ params: { sessionId, prompt }, client: paseo }) => {
    const say = (text: string) =>
      paseo.notify(methods.client.session.update, {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `${text}\n` } },
      });
    const lines = prompt.flatMap((block) => (block.type === "text" ? block.text.split("\n") : []));
    const tools = await connect(sessions.get(sessionId) ?? []);
    try {
      for (const line of lines.map((text) => text.trim()).filter(Boolean)) {
        if (line === "tools") {
          const offered = await tools.listTools();
          await say(offered.tools.map(({ name }) => name).join("\n"));
          continue;
        }
        // Probe: `tell <text>` echoes, and `question <JSON schema>` asks as a provider's own question tool does.
        if (line.startsWith("tell ")) {
          await say(`Got: ${line.slice(5)}`);
          continue;
        }
        if (line.startsWith("question ")) {
          const requestedSchema = JSON.parse(line.slice(9)) as never;
          const answer = await paseo.request(methods.client.elicitation.create, {
            sessionId,
            mode: "form",
            message: "Two questions",
            requestedSchema,
          });
          await say(JSON.stringify(answer));
          continue;
        }
        const [, name, input] = /^(\w+) (\{.*\})$/.exec(line) ?? [];
        // Probe: notices from child agents are prose, which a model reads and this only repeats.
        if (!name || !input) {
          await say(`Read: ${line}`);
          continue;
        }
        const result = await tools.callTool(
          { name, arguments: JSON.parse(input) as Record<string, unknown> },
          undefined,
          { timeout: 30 * 60_000 },
        );
        await say(JSON.stringify(result.content));
      }
      return { stopReason: "end_turn" };
    } finally {
      await tools.close();
    }
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
