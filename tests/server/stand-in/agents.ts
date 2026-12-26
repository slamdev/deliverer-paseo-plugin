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
import type { Paseo, Workspace } from "./paseo";

type Handle = ReturnType<PluginServerContext["paseo"]["workspaces"]["ref"]>;
type CreateOptions = Parameters<Handle["agents"]["create"]>[0];
type AgentHandle = Awaited<ReturnType<Handle["agents"]["create"]>>;
type SendOptions = Parameters<AgentHandle["send"]>[1];
type Snapshot = NonNullable<Awaited<ReturnType<AgentHandle["refresh"]>>>["agent"];
// Paseo's label for the agent that started this one.
const PARENT = "paseo.parent-agent-id";

// What an agent passes to Paseo's tool `create_agent`, as far as the plugin has a say in it.
interface ChildOptions {
  title: string;
  // In the form "provider/model".
  provider: string;
  settings?: { modeId?: string; thinkingOptionId?: string };
  // Its parent's, unless given.
  workspaceId?: string;
}

type Prompt = Pick<PluginHookPayload<"agent.permission.before">["request"], "kind" | "name">;

// An agent as Paseo runs it. A test plays its part: it calls the tools it was offered.
export class Agent {
  readonly #paseo: Paseo;
  readonly id: string;
  readonly #workspace: Workspace;
  readonly created: CreateOptions;
  model: string | undefined;
  // What it was sent after its first prompt, in order.
  readonly messages: { text: string; options: SendOptions }[] = [];
  #tools: AgentToolDefinition[] = [];
  #status: Snapshot["status"] = "initializing";
  #permissions: Snapshot["pendingPermissions"] = [];
  #archived = false;
  // What it waits for after its turn.
  #waitsFor = { childAgents: 0, commands: 0 };

  constructor(paseo: Paseo, workspaceId: string, created: CreateOptions) {
    this.#paseo = paseo;
    this.id = created.agentId ?? crypto.randomUUID();
    this.#workspace = paseo.workspace(workspaceId);
    this.created = created;
  }

  get workspaceId(): string {
    return this.#workspace.id;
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

  // What Paseo's client says about it, as far as the plugin reads it.
  get snapshot(): Snapshot {
    const { childAgents, commands } = this.#waitsFor;
    return only<Snapshot>("agent snapshot", {
      id: this.id,
      title: this.created.title ?? null,
      labels: { ...this.created.labels },
      status: this.#status,
      nextTurnPending: undefined,
      waitingOn: childAgents + commands,
      backgroundWork: { count: commands },
      pendingPermissions: structuredClone(this.#permissions),
      archivedAt: this.#archived ? new Date(0).toISOString() : null,
    });
  }

  // What Paseo's hooks say about an agent, which lacks its labels, model and mode.
  get forHooks(): PluginHookAgent {
    return {
      id: this.id,
      workspaceId: this.workspaceId,
      parentAgentId: this.created.labels?.[PARENT] ?? null,
      provider: this.created.config.provider.split("/")[0] ?? "",
      cwd: this.#workspace.directory,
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

  // Calls Paseo's tool `create_agent`. Rejects with what the tool answers when no agent was created.
  async createChild({ title, provider, settings = {}, workspaceId = this.workspaceId }: ChildOptions): Promise<Agent> {
    const { modeId: ownMode, provider: own } = this.created.config;
    // Paseo passes the parent's mode on to a child of the same provider.
    const inherited = provider.split("/")[0] === own.split("/")[0] ? ownMode : undefined;
    const { id } = await createAgent(this.#paseo, workspaceId, {
      title,
      background: this.created.background,
      labels: { [PARENT]: this.id },
      config: { provider, modeId: settings.modeId ?? inherited, thinkingOptionId: settings.thinkingOptionId },
      prompt: `Do what "${title}" says`,
    });
    const child = this.#paseo.agents.find((agent) => agent.id === id);
    if (!child) throw new Error(`Paseo has no agent ${id}`);
    return child;
  }

  // Calls Paseo's tool `create_workspace` for a worktree. Its new branch starts at the agent's own, unless it exists.
  createWorkspace(branch: string, { exists = false } = {}): Workspace {
    return this.#paseo.addWorktree(this.workspaceId, branch, { exists });
  }

  // Paseo starts one for each message, and also for news of a child agent. Nobody hears of it without the plugin.
  startTurn({ unheard = false } = {}): void {
    this.#status = "running";
    if (!unheard) this.#paseo.plugin.emit("agent.turn.before", { agent: this.forHooks, turnId: crypto.randomUUID() });
    this.#paseo.tellOfAgent(this);
  }

  endTurn(outcome: PluginHookPayload<"agent.turn.after">["outcome"] = { kind: "completed" }): void {
    this.#permissions = [];
    this.#paseo.plugin.emit("agent.turn.after", { agent: this.forHooks, turnId: crypto.randomUUID(), outcome });
    this.#become(outcome.kind === "failed" ? "error" : "idle");
  }

  // A restart of Paseo ends its turn, and no hook tells of that.
  cutOff(): void {
    this.#become("closed");
  }

  #become(status: Snapshot["status"]): void {
    this.#status = status;
    this.#paseo.tellOfAgent(this);
  }

  waitFor(what: { childAgents?: number; commands?: number }): void {
    this.#waitsFor = { childAgents: 0, commands: 0, ...what };
    this.#paseo.tellOfAgent(this);
  }

  get isInTurn(): boolean {
    return this.#status === "running";
  }

  // The human types it in the agent's chat. It starts a turn, and stops one that still runs unless it goes into that.
  // Before it does, but after the plugin was told of it, `meanwhile` happens.
  async hear(text: string, { into, meanwhile }: { into?: "running turn"; meanwhile?: () => void } = {}): Promise<void> {
    const activeTurnBehavior = into ? "steer" : "interrupt";
    const message = { text, source: "user" as const, activeTurnBehavior, messageId: crypto.randomUUID() };
    await this.#paseo.plugin.admitMessage({ agent: this.forHooks, ...message });
    meanwhile?.();
    if (into && this.isInTurn) return;
    this.#archived = false;
    if (this.isInTurn) this.endTurn({ kind: "canceled", reason: "Interrupted" });
    this.startTurn();
  }

  // In the middle of a turn, Paseo cancels that first, but not when it archives the agent with its workspace.
  archive({ withWorkspace = false } = {}): void {
    if (this.#archived) return;
    this.#waitsFor = { childAgents: 0, commands: 0 };
    if (this.isInTurn && !withWorkspace) this.endTurn({ kind: "canceled", reason: "Interrupted" });
    this.#archived = true;
    this.#become("closed");
  }

  unarchive(): void {
    this.#archived = false;
    this.#paseo.tellOfAgent(this);
  }

  // Asks the human for something in the provider's own way. Resolves to what the plugin answers in their place, and
  // without that the prompt shows.
  async askPermission(prompt: Prompt): Promise<PluginAgentPermissionDecision> {
    const request = { id: crypto.randomUUID(), provider: this.forHooks.provider, ...prompt };
    const decision = await this.#paseo.plugin.decidePermission({ agent: this.forHooks, request });
    if (!decision || decision.type === "passthrough") {
      this.#permissions.push(request);
      this.#paseo.tellOfAgent(this);
    }
    return decision;
  }

  // The human answers its permission prompt.
  allow(): void {
    this.#permissions = [];
    this.#paseo.tellOfAgent(this);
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
      await paseo.plugin.admitMessage({ agent: agent.forHooks, text, source: "user", messageId: options?.messageId });
      await paseo.sendTakes;
      if (paseo.cannotSend) throw new Error(paseo.cannotSend);
      agent.messages.push({ text, options: structuredClone(options) });
    },
    // Returns once the turn has ended. An agent that is in none is left as it is.
    cancel: async () => {
      const agent = paseo.agents.find((known) => known.id === id);
      if (!agent) throw new Error(`Agent ${id} not found`);
      if (!agent.isInTurn) return;
      await new Promise(setImmediate);
      if (paseo.cannotStop) throw new Error(paseo.cannotStop);
      agent.endTurn({ kind: "canceled", reason: "Interrupted" });
      paseo.afterCancel?.(agent);
    },
    refresh: async () => {
      const agent = paseo.agents.find((known) => known.id === id);
      return agent ? { agent: agent.snapshot, project: null } : null;
    },
  });
}

// In Paseo's own order: the plugin hears of the agent and its first turn before its call returns.
export async function createAgent(paseo: Paseo, workspaceId: string, options: CreateOptions): Promise<AgentHandle> {
  const created = structuredClone(options);
  const [, provider, model] = /^([^/]+)\/(.+)$/.exec(created.config.provider) ?? [];
  if (!provider || !model) throw new Error('Expected config.provider in "provider/model" format');
  const { modeId, thinkingOptionId } = created.config;
  // The agent it is for isn't known here: neither its id nor its labels.
  const { metadata } = await paseo.plugin.before("agent.create.before", {
    config: { provider, model, modeId, thinkingOptionId, cwd: paseo.workspace(workspaceId).directory },
    metadata: created.metadata ?? {},
    workspaceId,
  });
  const agent = new Agent(paseo, workspaceId, { ...created, metadata });
  if (paseo.agents.some(({ id }) => id === agent.id)) throw new Error(`Agent ${agent.id} exists already`);
  if (created.prompt) {
    await paseo.plugin.admitMessage({ agent: agent.forHooks, text: created.prompt, source: "user" });
  }
  await agent.open("create");
  await paseo.createTakes;
  if (paseo.cannotStart) throw new Error(paseo.cannotStart);
  // Paseo reads this name as "none", and takes the provider's own choice.
  agent.model = model === "default" ? undefined : model;
  paseo.agents.push(agent);
  paseo.plugin.emit("agent.create.after", { agent: agent.forHooks });
  if (created.prompt) agent.startTurn();
  if (paseo.answerLost) throw new Error(paseo.answerLost);
  return agentHandle(paseo, agent.id);
}
