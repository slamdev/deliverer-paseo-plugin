import { isDeepStrictEqual } from "node:util";
import type {
  AgentToolDefinition,
  AgentToolResult,
  PluginAccount,
  PluginAgentPermissionDecision,
  PluginHookAgent,
  PluginHookPayload,
  PluginServerContext,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import { z } from "zod";
import { only } from "../../only";
import { human, own, system } from "./accounts";
import type { Paseo, Workspace } from "./paseo";

type Handle = ReturnType<PluginServerContext["paseo"]["workspaces"]["ref"]>;
type OwnOptions = Parameters<Handle["agents"]["create"]>[0];
// An agent that starts another can also set the options of the provider.
type CreateOptions = OwnOptions & { config: { providerOptions?: Record<string, unknown> } };
type AgentHandle = Awaited<ReturnType<Handle["agents"]["create"]>>;
type SendOptions = Parameters<AgentHandle["send"]>[1];
type Snapshot = NonNullable<Awaited<ReturnType<AgentHandle["refresh"]>>>["agent"];
// What an agent can wait for. A watch is one for a pull request, and a subagent one of its provider's.
const NOTHING = { childAgents: 0, commands: 0, watches: 0, heartbeats: 0, subagents: 0 };

// Paseo's label for the agent that started this one.
const PARENT = "paseo.parent-agent-id";

// What an agent passes to Paseo's tool `create_agent`, as far as the plugin has a say in it.
interface ChildOptions {
  title: string;
  // In the form "provider/model".
  provider: string;
  settings?: { modeId?: string; thinkingOptionId?: string; features?: Record<string, unknown> };
  // Its parent's, unless given.
  workspaceId?: string;
}

interface HearOptions {
  into?: "running turn";
  meanwhile?: () => void | Promise<void>;
  from?: PluginAccount;
}

type Queue = Awaited<ReturnType<AgentHandle["queue"]["list"]>>;
type Queued = Queue["items"][number];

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
  #waitsFor = NOTHING;
  // Whether the human has written to it.
  #wasHeard = false;
  // Whether its first prompt is on its way to its provider, or was cancelled before it got there.
  firstPrompt: "none" | "on its way" | "lost" | "arrived" = "none";
  // Whether it has not said or done anything yet.
  isSilent = false;
  // Whether Paseo lacks its provider at the moment.
  providerUnavailable = false;
  #queue: Queued[] = [];
  readonly #queueListeners = new Set<(queue: Queue) => void>();
  #turnId = "";
  // Whose message started its last turn.
  #turnBy = system;
  // Of its last turn that has ended. One that a restart cuts off never counts.
  #settledTurnId: string | null = null;
  #lastError: string | undefined;
  // How often Paseo itself has continued it after a restart.
  resumed = 0;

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
    const { childAgents, commands, watches } = this.#waitsFor;
    const runningCount = commands + watches;
    return only<Snapshot>("agent snapshot", {
      id: this.id,
      workspaceId: this.workspaceId,
      cwd: this.#workspace.directory,
      title: this.created.title ?? null,
      labels: { ...this.created.labels },
      status: this.#status,
      nextTurnPending: undefined,
      waitingOn: childAgents + runningCount,
      backgroundWork: { count: this.backgroundWork.length, runningCount },
      lastUserMessageAt: this.#wasWrittenTo ? new Date(0).toISOString() : null,
      persistence:
        this.firstPrompt === "arrived" && !this.providerUnavailable
          ? { provider: this.forHooks.provider, sessionId: this.id }
          : null,
      providerUnavailable: this.providerUnavailable || undefined,
      pendingPermissions: structuredClone(this.#permissions),
      archivedAt: this.#archived ? new Date(0).toISOString() : null,
      lastSettledTurnId: this.#settledTurnId,
      lastError: this.#lastError,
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
    const opened = await this.#paseo.before("agent.open.before", {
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
    const { modeId: ownMode, provider: own, providerOptions: ownOptions } = this.created.config;
    // Paseo passes the parent's mode and options on to a child of the same provider.
    const inherits = provider.split("/")[0] === own.split("/")[0];
    const { id } = await createAgent(this.#paseo, workspaceId, {
      title,
      background: this.created.background,
      labels: { [PARENT]: this.id },
      config: {
        provider,
        modeId: settings.modeId ?? (inherits ? ownMode : undefined),
        thinkingOptionId: settings.thinkingOptionId,
        providerOptions: { ...(inherits && ownOptions), ...settings.features },
      },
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

  // Paseo doesn't count the first prompt of an agent that another one started, which that one wrote.
  get #wasWrittenTo(): boolean {
    const wasPrompted = this.firstPrompt === "arrived" || this.firstPrompt === "lost";
    return this.#wasHeard || this.messages.length > 0 || (wasPrompted && !this.created.labels?.[PARENT]);
  }

  get timeline(): { item: { type: string } }[] {
    const prompt = { item: { type: "user_message" } };
    return this.isSilent ? [prompt] : [prompt, { item: { type: "assistant_message" } }];
  }

  get backgroundWork(): { id: string }[] {
    const { commands, watches, heartbeats } = this.#waitsFor;
    return [
      ...Array.from({ length: commands }, (_, index) => ({ id: `command-${index}` })),
      ...Array.from({ length: watches }, (_, index) => ({ id: `daemon:change-request-watch:${index}` })),
      ...Array.from({ length: heartbeats }, (_, index) => ({ id: `heartbeat:${index}` })),
    ];
  }

  get providerSubagents(): { status: string }[] {
    return Array.from({ length: this.#waitsFor.subagents }, () => ({ status: "running" }));
  }

  get queue(): Queue {
    return only<Queue>("queue", { held: this.#queue.some(({ held }) => held), items: [...this.#queue] });
  }

  followQueue(listener: (queue: Queue) => void): () => void {
    this.#queueListeners.add(listener);
    // Not at once, as with every answer of Paseo.
    queueMicrotask(() => this.#queueListeners.has(listener) && listener(this.queue));
    return () => void this.#queueListeners.delete(listener);
  }

  #changeQueue(items: Queued[]): void {
    this.#queue = items;
    for (const listener of this.#queueListeners) listener(this.queue);
  }

  // What was sent to it, but can't be handed on because Paseo can't open it.
  hold(id: string, text: string): void {
    const item = only<Queued>("queued message", { id, text, sender: { kind: "user" }, held: true, state: "queued" });
    this.#changeQueue([...this.#queue, item]);
  }

  // The human writes it for the time after the running turn.
  async queueUp(text: string): Promise<string> {
    const id = crypto.randomUUID();
    const message = { text, source: "queue" as const, messageId: id };
    await this.#paseo.admitMessage({ agent: this.forHooks, ...message }, human);
    const item = only<Queued>("queued message", { id, text, sender: { kind: "user" }, held: false, state: "queued" });
    this.#changeQueue([...this.#queue, item]);
    return id;
  }

  // The human deletes it again, or its turn is about to begin.
  unqueue(id: string): void {
    this.#changeQueue(this.#queue.filter((item) => item.id !== id));
  }

  // Paseo starts one for each message, and also for news of a child agent. The hooks name whose message it was. Claude
  // also begins some `byItself`.
  startTurn(by = system, { byItself = false } = {}): void {
    this.#turnBy = by;
    this.#status = "running";
    this.firstPrompt = "arrived";
    this.#turnId = `${byItself ? "autonomous-" : ""}${crypto.randomUUID()}`;
    this.#lastError = undefined;
    this.#paseo.emit("agent.turn.before", { agent: this.forHooks, turnId: this.#turnId }, by);
    this.#paseo.tellOfAgent(this);
  }

  endTurn(
    outcome: PluginHookPayload<"agent.turn.after">["outcome"] = { kind: "completed" },
    { withoutId = false, followedAtOnce = false } = {},
  ): void {
    this.#permissions = [];
    this.#settledTurnId = this.#turnId;
    if (outcome.kind === "failed") this.#lastError = outcome.error.message;
    const turnId = withoutId ? null : this.#turnId;
    this.#paseo.emit("agent.turn.after", { agent: this.forHooks, turnId, outcome }, this.#turnBy);
    // With a message that waited for this, Paseo tells only of the turn that this one starts.
    if (followedAtOnce) this.startTurn();
    else this.#become(outcome.kind === "failed" ? "error" : "idle");
  }

  // Whatever it was doing, Paseo stops. No hook tells of the turn that this cuts off, and what the agent waited for is
  // gone, which Paseo tells of first. Only what Paseo itself looks after goes on.
  close(): void {
    this.#permissions = [];
    const { watches, heartbeats } = this.#waitsFor;
    this.#waitsFor = { ...NOTHING, watches, heartbeats };
    if (!this.isInTurn) this.#paseo.tellOfAgent(this);
    this.#become("closed");
    this.#paseo.emit("agent.close.after", { agent: this.forHooks });
  }

  // Paseo itself has stopped. Returns what brings back what it looked after, which it does once all plugins have started.
  forgetWork(): () => void {
    const before = this.#waitsFor;
    this.#waitsFor = NOTHING;
    return () => this.waitFor(before);
  }

  // Paseo continues it with a message of its own, which no hook tells of.
  resume(): void {
    this.resumed += 1;
    this.startTurn();
  }

  #become(status: Snapshot["status"]): void {
    this.#status = status;
    this.#paseo.tellOfAgent(this);
  }

  waitFor(what: Partial<typeof NOTHING>): void {
    const { subagents: _, ...before } = this.#waitsFor;
    this.#waitsFor = { ...NOTHING, ...what };
    const { subagents: _subagents, ...now } = this.#waitsFor;
    // Of its provider's subagents, Paseo tells only those who follow them.
    if (!isDeepStrictEqual(before, now)) this.#paseo.tellOfAgent(this);
  }

  get hasLostItsPrompt(): boolean {
    return this.firstPrompt === "lost";
  }

  get isInTurn(): boolean {
    return this.#status === "running";
  }

  // The human types it in the agent's chat. It starts a turn, and stops one that still runs unless it goes into that.
  // Before it does, but after the plugin was told of it, `meanwhile` happens. `from` is the account of another sender,
  // such as a plugin.
  async hear(text: string, { into, meanwhile, from = human }: HearOptions = {}): Promise<void> {
    const activeTurnBehavior = into ? "steer" : "interrupt";
    const message = { text, source: "user" as const, activeTurnBehavior, messageId: crypto.randomUUID() };
    await this.#paseo.admitMessage({ agent: this.forHooks, ...message }, from);
    await meanwhile?.();
    this.#wasHeard = true;
    if (into && this.isInTurn) return;
    this.#archived = false;
    if (this.isInTurn) this.endTurn({ kind: "canceled", reason: "Interrupted" });
    this.startTurn(from);
  }

  // In the middle of a turn, Paseo cancels that first, but not when it archives the agent with its workspace.
  archive({ withWorkspace = false } = {}): void {
    if (this.#archived) return;
    if (this.firstPrompt === "on its way") this.firstPrompt = "lost";
    this.#waitsFor = NOTHING;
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

// What Paseo's client for an account gives the plugin for an agent that exists, or doesn't.
export function agentHandle(paseo: Paseo, id: string, account: PluginAccount): AgentHandle {
  const find = (): Agent => {
    const agent = paseo.agents.find((known) => known.id === id);
    if (!agent) throw new Error(`Agent not found: ${id}`);
    return agent;
  };
  return only<AgentHandle>("agent", {
    id,
    // Returns once Paseo has the message, which can be long before the agent reads it. Paseo takes the same message
    // once, however often it is sent.
    send: async (text, options) => {
      const agent = paseo.agents.find((known) => known.id === id);
      if (!agent) throw new Error(`Agent not found: ${id}`);
      const known = agent.messages.find(({ options: { messageId } = {} }) => messageId === options?.messageId);
      if (known && known.text !== text) throw new Error("agent_request_key_conflict");
      if (known) return;
      const messageId = options?.messageId;
      await paseo.admitMessage({ agent: agent.forHooks, text, source: "user", messageId }, account);
      await paseo.untilPluginStops(paseo.sendTakes);
      if (paseo.cannotSend) throw new Error(paseo.cannotSend);
      agent.unarchive();
      if (paseo.cannotOpen && messageId) agent.hold(messageId, text);
      agent.messages.push({ text, options: structuredClone(options) });
      await paseo.untilPluginStops(paseo.sendAnswerTakes);
    },
    unarchive: async () => {
      paseo.agents.find((known) => known.id === id)?.unarchive();
    },
    // Returns once the turn has ended. An agent that is in none is left as it is.
    cancel: async () => {
      const agent = paseo.agents.find((known) => known.id === id);
      if (!agent) throw new Error(`Agent ${id} not found`);
      if (agent.firstPrompt === "on its way") agent.firstPrompt = "lost";
      if (!agent.isInTurn) return;
      await new Promise(setImmediate);
      if (paseo.cannotStop) throw new Error(paseo.cannotStop);
      agent.endTurn({ kind: "canceled", reason: "Interrupted" });
      paseo.afterCancel?.(agent);
    },
    archive: async () => {
      const agent = paseo.agents.find((known) => known.id === id);
      if (!agent) throw new Error(`Agent ${id} not found`);
      agent.archive();
      return { archivedAt: new Date().toISOString() };
    },
    refresh: async () => {
      const agent = paseo.agents.find((known) => known.id === id);
      if (paseo.cannotLookUpAny) throw new Error(paseo.cannotLookUpAny);
      if (agent && agent === paseo.cannotLookUp) throw new Error("The entry of this agent is damaged");
      const found = agent ? { agent: agent.snapshot, project: null } : null;
      await paseo.lookUpTakes;
      return found;
    },
    backgroundWork: only<AgentHandle["backgroundWork"]>("background work", {
      list: (async () => find().backgroundWork) as unknown as AgentHandle["backgroundWork"]["list"],
    }),
    providerSubagents: only<AgentHandle["providerSubagents"]>("subagents of the provider", {
      list: (async () => ({
        subagents: find().providerSubagents,
      })) as unknown as AgentHandle["providerSubagents"]["list"],
    }),
    timeline: only<AgentHandle["timeline"]>("timeline", {
      refetch: (async () => ({ entries: find().timeline })) as unknown as AgentHandle["timeline"]["refetch"],
    }),
    queue: only<AgentHandle["queue"]>("queue", {
      list: async () => find().queue,
      subscribe: ((listener: (queue: Queue) => void) =>
        find().followQueue(listener)) as AgentHandle["queue"]["subscribe"],
    }),
  });
}

// Goes on without the plugin. The same key again gives the same agent, unless a restart of Paseo came in between. Paseo
// remembers what it was asked for with a key, also after a failure or a restart, and takes nothing else with it.
export async function createAgent(paseo: Paseo, workspaceId: string, options: CreateOptions): Promise<AgentHandle> {
  const key = options.idempotencyKey ?? crypto.randomUUID();
  const request = JSON.stringify([workspaceId, options]);
  if ((paseo.creationRequests.get(key) ?? request) !== request) throw new Error("agent_request_key_conflict");
  paseo.creationRequests.set(key, request);
  const creation = paseo.creations.get(key) ?? create(paseo, workspaceId, options);
  paseo.creations.set(key, creation);
  // A failed start can be tried again.
  creation.catch(() => paseo.creations.delete(key));
  return creation;
}

// In Paseo's own order: the plugin hears of the agent and its first turn before its call returns.
async function create(paseo: Paseo, workspaceId: string, options: CreateOptions): Promise<AgentHandle> {
  const { idempotencyKey: _, ...rest } = options;
  const created = structuredClone(rest);
  const [, provider, model] = /^([^/]+)\/(.+)$/.exec(created.config.provider) ?? [];
  if (!provider || !model) throw new Error('Expected config.provider in "provider/model" format');
  // Paseo puts this level in another form before it asks the plugin.
  if (created.config.thinkingOptionId === "ultracode") {
    created.config.thinkingOptionId = "xhigh";
    created.config.providerOptions = { ...created.config.providerOptions, ultracode: true };
  }
  const { modeId, thinkingOptionId, providerOptions } = created.config;
  // The agent it is for isn't known here: neither its id nor its labels.
  const { metadata } = await paseo.before("agent.create.before", {
    config: {
      provider,
      model,
      modeId,
      thinkingOptionId,
      providerOptions,
      cwd: paseo.workspace(workspaceId).directory,
    },
    metadata: created.metadata ?? {},
    workspaceId,
  });
  const agent = new Agent(paseo, workspaceId, { ...created, metadata });
  if (paseo.agents.some(({ id }) => id === agent.id)) throw new Error(`Agent ${agent.id} exists already`);
  if (created.prompt) {
    await paseo.admitMessage({ agent: agent.forHooks, text: created.prompt, source: "user" }, own);
  }
  await agent.open("create");
  await paseo.untilRestart(paseo.createTakes);
  if (paseo.cannotStart) throw new Error(paseo.cannotStart);
  // Paseo reads this name as "none", and takes the provider's own choice.
  agent.model = model === "default" ? undefined : model;
  paseo.agents.push(agent);
  paseo.emit("agent.create.after", { agent: agent.forHooks });
  paseo.tellOfAgent(agent);
  if (created.prompt) {
    agent.firstPrompt = "on its way";
    await paseo.untilRestart(paseo.promptTakes);
    if (!agent.hasLostItsPrompt) agent.startTurn(own);
  }
  if (paseo.answerLost) throw new Error(paseo.answerLost);
  return agentHandle(paseo, agent.id, own);
}
