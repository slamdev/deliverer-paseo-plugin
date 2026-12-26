import type {
  AgentToolDefinition,
  AgentToolResult,
  PluginAgentPermissionDecision,
  PluginHookAgent,
  PluginHookPayload,
  PluginServerContext,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import { z } from "zod";
import { only } from "../../only";
import type { Paseo } from "./paseo";

type Handle = ReturnType<PluginServerContext["paseo"]["workspaces"]["ref"]>;
type CreateOptions = Parameters<Handle["agents"]["create"]>[0];
type AgentHandle = Awaited<ReturnType<Handle["agents"]["create"]>>;
type SendOptions = Parameters<AgentHandle["send"]>[1];

// An agent as Paseo runs it. A test plays its part: it calls the tools it was offered.
export class Agent {
  readonly #paseo: Paseo;
  readonly id: string;
  readonly workspaceId: string;
  readonly created: CreateOptions;
  model: string | undefined;
  // What it was sent after its first prompt, in order.
  readonly messages: { text: string; options: SendOptions }[] = [];
  #tools: AgentToolDefinition[] = [];

  constructor(paseo: Paseo, workspaceId: string, created: CreateOptions) {
    this.#paseo = paseo;
    this.id = created.agentId ?? crypto.randomUUID();
    this.workspaceId = workspaceId;
    this.created = created;
  }

  get tools(): string[] {
    return this.#tools.map(({ name }) => name);
  }

  describe(tool: string): string | undefined {
    return this.#tools.find(({ name }) => name === tool)?.description;
  }

  // The names of a tool's fields, from the JSON schema that Paseo hands to agents.
  describeInput(tool: string): string[] {
    const input = this.#tools.find(({ name }) => name === tool)?.input;
    return input ? Object.keys(z.toJSONSchema(input).properties ?? {}) : [];
  }

  // What Paseo's hooks say about an agent, which lacks its labels, model and mode.
  get forHooks(): PluginHookAgent {
    return {
      id: this.id,
      workspaceId: this.workspaceId,
      parentAgentId: null,
      provider: this.created.config.provider.split("/")[0] ?? "",
      cwd: this.#paseo.workspace(this.workspaceId).directory,
      title: this.created.title ?? null,
      background: this.created.background ?? false,
      metadata: this.created.metadata ?? {},
    };
  }

  async open(reason: PluginSessionOpenRequest["reason"]): Promise<void> {
    const { id, workspaceId, provider, cwd, title, background, metadata } = this.forHooks;
    const opened = await this.#paseo.plugin.before("agent.open.before", {
      agentId: id,
      workspaceId,
      provider,
      cwd,
      reason,
      purpose: "interactive",
      title,
      background,
      labels: { ...this.created.labels },
      metadata,
      capabilities: { tools: true, disabledTools: [], appendSystemPrompt: true, mcpServers: true },
      tools: [],
      env: {},
      mcpServers: {},
    });
    this.#tools = opened.tools;
  }

  async callTool(name: string, input: unknown): Promise<AgentToolResult> {
    const tool = this.#tools.find((offered) => offered.name === name);
    if (!tool) throw new Error(`Paseo offers this agent no tool ${name}`);
    const { data, error } = tool.input.safeParse(input);
    if (error) return { isError: true, text: `Invalid arguments for tool ${name}: ${error.message}` };
    return tool.execute(data, {
      agent: this.forHooks,
      paseo: this.#paseo.api,
      notifications: only("notifications", {}),
      signal: new AbortController().signal,
    });
  }

  // Paseo starts one for each message, and also for news of a child agent.
  startTurn(): void {
    this.#paseo.plugin.emit("agent.turn.before", { agent: this.forHooks, turnId: crypto.randomUUID() });
  }

  endTurn(outcome: PluginHookPayload<"agent.turn.after">["outcome"] = { kind: "completed" }): void {
    this.#paseo.plugin.emit("agent.turn.after", { agent: this.forHooks, turnId: crypto.randomUUID(), outcome });
  }

  // Asks the human for something in the provider's own way. Resolves to what the plugin answers in their place.
  async askPermission(
    request: Pick<PluginHookPayload<"agent.permission.before">["request"], "kind" | "name">,
  ): Promise<PluginAgentPermissionDecision> {
    return this.#paseo.plugin.decidePermission({
      agent: this.forHooks,
      request: { id: crypto.randomUUID(), provider: this.forHooks.provider, ...request },
    });
  }
}

// What Paseo's client gives the plugin for an agent that exists, or doesn't.
export function agentHandle(paseo: Paseo, id: string): AgentHandle {
  return only<AgentHandle>("agent", {
    id,
    // Returns once Paseo has the message, which can be long before the agent reads it.
    send: async (text, options) => {
      const agent = paseo.agents.find((known) => known.id === id);
      if (!agent) throw new Error(`Agent not found: ${id}`);
      await paseo.sendTakes;
      if (paseo.cannotSend) throw new Error(paseo.cannotSend);
      agent.messages.push({ text, options: structuredClone(options) });
    },
  });
}

// In Paseo's own order: the plugin hears of the agent and its first turn before its call returns.
export async function createAgent(paseo: Paseo, workspaceId: string, options: CreateOptions): Promise<AgentHandle> {
  const created = structuredClone(options);
  const [, provider, model] = /^([^/]+)\/(.+)$/.exec(created.config.provider) ?? [];
  if (!provider || !model) throw new Error('Expected config.provider in "provider/model" format');
  const agent = new Agent(paseo, workspaceId, created);
  if (paseo.agents.some(({ id }) => id === agent.id)) throw new Error(`Agent ${agent.id} exists already`);
  await agent.open("create");
  if (paseo.cannotStart) throw new Error(paseo.cannotStart);
  // Paseo reads this name as "none", and takes the provider's own choice.
  agent.model = model === "default" ? undefined : model;
  paseo.agents.push(agent);
  paseo.plugin.emit("agent.create.after", { agent: agent.forHooks });
  if (created.prompt) agent.startTurn();
  if (paseo.answerLost) throw new Error(paseo.answerLost);
  return agentHandle(paseo, agent.id);
}
