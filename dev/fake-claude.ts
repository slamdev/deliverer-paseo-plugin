// Stands in for Claude Code itself, without a model: Paseo runs it as the program of a provider that extends Claude, and
// it plays the script its project holds. It speaks the part of Claude Code's own protocol that this takes.
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { findScriptFolder, playPrompt, playStep } from "./fake-script.ts";

interface Prompt {
  type: "user";
  uuid: string;
  message: { content: string | { type: string; text?: string }[] };
}

type Received =
  | Prompt
  | { type: "control_request"; request_id: string; request: { subtype: string } }
  | { type: "control_response"; response: { request_id: string; response?: { mcp_response?: JSONRPCMessage } } };

const MODELS = [
  { value: "large", displayName: "Large", description: "" },
  { value: "small", displayName: "Small", description: "" },
];

const sessionId = randomUUID();
const stop = new AbortController();

function send(message: object): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

// Claude Code reaches Paseo's tools and the plugins' through the same pipe as everything else.
class PaseoTools implements Transport {
  onmessage?: (message: JSONRPCMessage) => void;
  readonly #requests = new Set<string>();

  async start(): Promise<void> {}
  async close(): Promise<void> {}

  async send(message: JSONRPCMessage): Promise<void> {
    const request_id = randomUUID();
    // The answer to a notification is a made-up one.
    if ("id" in message) this.#requests.add(request_id);
    send({
      type: "control_request",
      request_id,
      request: { subtype: "mcp_message", server_name: "paseo", message },
    });
  }

  receive(requestId: string, message: JSONRPCMessage | undefined): void {
    if (this.#requests.delete(requestId) && message) this.onmessage?.(message);
  }
}

const transport = new PaseoTools();
const tools = new Client({ name: "fake-claude", version: "0.0.0" });
let connected: Promise<void> | undefined;

function say(text: string): void {
  const message = { id: randomUUID(), type: "message", role: "assistant", content: [{ type: "text", text }] };
  send({ type: "assistant", message, parent_tool_use_id: null, uuid: randomUUID(), session_id: sessionId });
}

async function play(prompt: string): Promise<void> {
  const cwd = process.cwd();
  connected ??= tools.connect(transport);
  await connected;
  const turn = { sessionId, cwd, folder: await findScriptFolder(cwd), tools, stop: stop.signal, say };
  await playPrompt(turn, prompt, (step) => playStep(turn, step));
}

// Claude Code tells the running total of the session.
let totalCost = 0;
const TURN_COSTS = 0.25;

async function takeTurn({ uuid: command_uuid, message: { content } }: Prompt): Promise<void> {
  // These name the prompt that a turn belongs to. Paseo also sends prompts while a turn runs.
  const lifecycle = { type: "command_lifecycle", command_uuid, session_id: sessionId };
  send({ ...lifecycle, state: "started", uuid: randomUUID() });
  send({ type: "system", subtype: "init", uuid: randomUUID(), session_id: sessionId });
  const text = typeof content === "string" ? content : content.map((block) => block.text ?? "").join("\n");
  const error = await play(text).then(
    () => undefined,
    (reason: unknown) => String(reason),
  );
  // Claude Code reports a turn that failed this way too.
  const outcome = { subtype: "success", is_error: error !== undefined, result: error ?? "" };
  totalCost += TURN_COSTS;
  // Paseo takes the cost only from a result that also has a usage.
  const usage = { input_tokens: 1, output_tokens: 1 };
  send({ type: "result", ...outcome, usage, total_cost_usd: totalCost, uuid: randomUUID(), session_id: sessionId });
  send({ ...lifecycle, state: "completed", uuid: randomUUID() });
}

let turns = Promise.resolve();
for await (const line of createInterface({ input: process.stdin })) {
  const received = JSON.parse(line) as Received;
  if (received.type === "user") {
    turns = turns.then(() => takeTurn(received));
  } else if (received.type === "control_request") {
    const { request_id, request } = received;
    const response = request.subtype === "initialize" ? { commands: [], models: MODELS } : {};
    send({ type: "control_response", response: { subtype: "success", request_id, response } });
  } else if (received.type === "control_response") {
    transport.receive(received.response.request_id, received.response.response?.mcp_response);
  }
}
// Paseo closed the pipe.
stop.abort();
