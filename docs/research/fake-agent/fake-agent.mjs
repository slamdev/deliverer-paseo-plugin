// ACP agent whose "model" is a JavaScript function: the default export of $FAKE_AGENT_SCRIPT.
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { agent, methods, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const MODELS = (process.env.FAKE_AGENT_MODELS ?? "default").split(",");
const sessions = new Map();

const configOptions = (session) => [
  {
    type: "select",
    id: "model",
    name: "Model",
    category: "model",
    currentValue: session.model,
    options: MODELS.map((value) => ({ value, name: value })),
  },
];

function open(sessionId, { mcpServers }) {
  const session = { model: MODELS[0], mcpServers };
  sessions.set(sessionId, session);
  return { configOptions: configOptions(session) };
}

// Connects per prompt, so a tool list that changed since the last turn is seen.
async function connectTools(mcpServers) {
  const clients = [];
  const owner = new Map();
  for (const server of mcpServers.filter((entry) => entry.type === "http")) {
    const client = new Client({ name: "fake-agent", version: "0.0.0" });
    const headers = Object.fromEntries(server.headers.map(({ name, value }) => [name, value]));
    await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } }));
    clients.push(client);
    for (const tool of (await client.listTools()).tools) owner.set(tool.name, { client, server: server.name });
  }
  return { owner, close: () => Promise.all(clients.map((client) => client.close())) };
}

async function loadScript() {
  const file = process.env.FAKE_AGENT_SCRIPT;
  // The query defeats the module cache, so a test may rewrite the file between turns.
  return (await import(`${pathToFileURL(file)}?v=${statSync(file).mtimeMs}`)).default;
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
  .onRequest(methods.agent.session.load, ({ params }) => open(params.sessionId, params))
  .onRequest(methods.agent.session.setConfigOption, ({ params }) => {
    const session = sessions.get(params.sessionId);
    if (params.configId === "model") session.model = params.value;
    return { configOptions: configOptions(session) };
  })
  .onNotification(methods.agent.session.cancel, ({ params }) => sessions.get(params.sessionId)?.abort?.abort())
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    const { sessionId } = params;
    const session = sessions.get(sessionId);
    const { signal } = (session.abort = new AbortController());
    const update = (value) => client.notify(methods.client.session.update, { sessionId, update: value });
    const tools = await connectTools(session.mcpServers);
    try {
      const script = await loadScript();
      await script({
        model: session.model,
        prompt: params.prompt.map((block) => (block.type === "text" ? block.text : "")).join("\n"),
        signal,
        tools: [...tools.owner.keys()],
        say: (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } }),
        async callTool(name, args = {}) {
          const target = tools.owner.get(name);
          if (!target) throw new Error(`No tool ${name}; have ${[...tools.owner.keys()].join(", ")}`);
          const toolCallId = randomUUID();
          const title = `mcp__${target.server}__${name}`;
          await update({ sessionUpdate: "tool_call", toolCallId, title, kind: "other", status: "in_progress", rawInput: args });
          const result = await target.client.callTool({ name, arguments: args }, undefined, { signal });
          const status = result.isError ? "failed" : "completed";
          await update({ sessionUpdate: "tool_call_update", toolCallId, status, rawOutput: result });
          return result;
        },
      });
      return { stopReason: "end_turn" };
    } catch (error) {
      if (signal.aborted) return { stopReason: "cancelled" };
      throw error;
    } finally {
      await tools.close();
    }
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
