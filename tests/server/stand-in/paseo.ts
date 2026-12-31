import { execFileSync } from "node:child_process";
import path from "node:path";
import type {
  PluginAccount,
  PluginHookPayload,
  PluginHookRequests,
  PluginHooks,
  PluginServerContext,
} from "@getpaseo/plugin/server";
import { vi } from "vitest";
import { human, own } from "./accounts";
import { type Agent, agentHandle, createAgent, type Sender } from "./agents";
import { reasonOf } from "../../../shared/reason-of";
import { only } from "../../only";
import { type By, Plugin } from "./plugin";

type Api = PluginServerContext["paseo"];
type Providers = Awaited<ReturnType<Api["providers"]["waitForReady"]>>["entries"];
type Refreshed = NonNullable<Awaited<ReturnType<ReturnType<Api["workspaces"]["ref"]>["refresh"]>>>;
type Config = Awaited<ReturnType<Api["config"]["get"]>>["config"];

type Notification = Parameters<PluginServerContext["notifications"]["send"]>[0];

type Archived = Pick<
  Awaited<ReturnType<ReturnType<Api["workspaces"]["ref"]>["archive"]>>,
  "archivedAt" | "error" | "warnings"
> & {
  // Paseo sends it, though its published type leaves it out.
  directoryLeftBehind?: { path: string; reason: string };
};

export interface Workspace {
  id: string;
  directory: string;
  name?: string;
  // Of the agent that created it. A human's has none.
  parentWorkspaceId?: string;
  // Whether Paseo created its folder, and so deletes it when the workspace is archived.
  isWorktree?: boolean;
  // The root of that worktree, if the project is a folder inside it.
  root?: string;
  createdAt?: string;
  // Whether it has no project, as with the isolation `managed`. Paseo hides it from plugins.
  isProjectless?: boolean;
  // Since when Paseo is archiving it.
  archivingAt?: string;
  // What plugins keep on it.
  metadata?: Refreshed["metadata"];
}

type CreateRequest = PluginHookRequests["workspace.create.before"];
export type FirstMessage = Pick<NonNullable<CreateRequest["agent"]>, "images" | "attachments"> &
  Sender & {
    prompt: string;
    // Whether the human has chosen "No project".
    isProjectless?: boolean;
    // Whether the human has chosen the isolation "New worktree".
    isNewWorktree?: boolean;
    // Whether the human has chosen a terminal program instead of an agent. Paseo gives it the text, not the plugin.
    isForTerminal?: boolean;
  };

const git = (folder: string, ...args: string[]) =>
  execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", stdio: "pipe" });

const modes = [
  { id: "default", label: "Always Ask" },
  { id: "auto", label: "Auto" },
];

// Something that will fail, whether or not anyone waits for it then.
function failure(): { promise: Promise<never>; reject: (error: Error) => void } {
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<never>((_resolve, rejects) => (reject = rejects));
  promise.catch(() => {});
  return { promise, reject };
}

// Stands in for Paseo's daemon. It outlives the plugin's process, as Paseo does.
export class Paseo {
  readonly dataDir: string;
  readonly workspaces: Workspace[] = [];
  // In the order they were created.
  readonly agents: Agent[] = [];
  #settings: unknown = {};
  // What Paseo offers to choose from.
  providers: Providers = [
    {
      provider: "fake",
      label: "Fake agent",
      status: "ready",
      enabled: true,
      models: [
        { provider: "fake", id: "large", label: "Large" },
        { provider: "fake", id: "small", label: "Small", thinkingOptions: [{ id: "high", label: "High" }] },
      ],
      modes,
    },
    {
      provider: "claude",
      label: "Claude",
      status: "ready",
      enabled: true,
      models: [
        {
          provider: "claude",
          id: "claude-opus-5-6",
          label: "Opus 5.6",
          thinkingOptions: [{ id: "medium", label: "Medium" }],
        },
      ],
      modes,
    },
    {
      provider: "claude-work",
      label: "Claude at work",
      status: "ready",
      enabled: true,
      source: "custom",
      extends: "claude",
      models: [{ provider: "claude-work", id: "large", label: "Large" }],
      modes,
    },
    { provider: "plain", label: "Plain", status: "ready", enabled: true },
  ];
  // What the plugin waits for when it reads its settings.
  settingsTake: Promise<void> | undefined;
  // Why the plugin can't read them, for example because too many files are open.
  cannotReadSettings: string | undefined;
  // What it waits for before it says so.
  providersTake: Promise<void> | undefined;
  // Why it does not say so, for example because one of them did not answer in time.
  providersLate: string | undefined;
  // The parts of Paseo's own configuration that the plugin reads.
  config: Partial<Config> = {
    tools: { enabled: true, groups: { orchestration: true, schedules: true, changeRequests: true, browser: false } },
    providers: {},
    resumeOnStartup: false,
  };
  // Why no agent can start, for example because its provider's program is missing.
  cannotStart: string | undefined;
  // What a new agent waits for before it runs.
  createTakes: Promise<void> | undefined;
  // What a new agent waits for between its session's start and its first turn.
  promptTakes: Promise<void> | undefined;
  // What the plugin's call fails with although the agent has started, for example after its time limit.
  answerLost: string | undefined;
  // Why no message reaches an agent.
  cannotSend: string | undefined;
  // Whether it can't open an agent for a message that it has taken. It keeps that for the next one then.
  cannotOpen = false;
  // The agent that it can't look up, for example because its entry is damaged.
  cannotLookUp: Agent | undefined;
  // Why it can look up no agent at all.
  cannotLookUpAny: string | undefined;
  // What it waits for between reading what it knows of an agent and answering with that.
  lookUpTakes: Promise<void> | undefined;
  // Whether what it tells of agents is late. The hooks come before that.
  tellsLate = false;
  // What its news of an agent waits for between reading what it knows and telling that.
  newsTakes: Promise<void> | undefined;
  // Why no agent's turn can be cancelled.
  cannotStop: string | undefined;
  // Why Paseo gives no list of agents.
  cannotList: string | undefined;
  // What a message waits for before it reaches its agent or fails.
  sendTakes: Promise<void> | undefined;
  // How many messages have begun to wait for one.
  heldSends = 0;
  // What the plugin's call waits for after its message has reached the agent.
  sendAnswerTakes: Promise<void> | undefined;
  // What Paseo waits for between the plugin's cleanup and the end of its client.
  stopTakes: Promise<void> | undefined;
  // What an agent that is being stopped waits for.
  cancelTakes: Promise<void> | undefined;
  // What Paseo waits for before it refuses to create an agent that it was asked for otherwise before.
  refusalTakes: Promise<void> | undefined;
  // What an agent does right after it was stopped.
  afterCancel: ((agent: Agent) => void) | undefined;
  // What happens to a workspace that is being archived: before Paseo looks at it, or before it deletes its folder.
  duringArchive: ((workspace: Workspace, moment: "before checks" | "before deletion") => void) | undefined;
  // What Paseo waits for between archiving the agents of a workspace and the workspace itself, such as its terminals.
  archiveTakes: Promise<void> | undefined;
  // What it waits for between archiving a workspace and deleting its folder, such as the teardown commands of the project.
  teardownTakes: Promise<void> | undefined;
  // Why such a command fails, for which Paseo keeps the folder.
  teardownFails: string | undefined;
  // Why it renames no workspace.
  cannotRename: string | undefined;
  // What it waits for before it renames one.
  renameTakes: Promise<void> | undefined;
  // Whether the plugin has sent so many notifications that Paseo drops the next ones.
  tooManyNotifications = false;
  // What the plugin's hooks for events threw. A test that expects some takes them out.
  readonly hookErrors: unknown[] = [];
  // What reached the human, in order.
  readonly notifications: Notification[] = [];
  // By their idempotency keys.
  readonly creations = new Map<string, ReturnType<typeof createAgent>>();
  readonly creationRequests = new Map<string, string>();
  #plugin: Plugin | undefined;
  #pluginStops = failure();
  #restarts = failure();
  // What the plugin does with news of agents, once it has also asked for them.
  readonly #agentListeners = new Set<Parameters<Api["agents"]["subscribe"]>[0]>();
  #tellsOfAgents = false;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  // What the settings screen has stored. The plugin hears of a change, unless it can't be read.
  get settings(): unknown {
    return this.#settings;
  }

  set settings(settings: unknown) {
    this.#settings = settings;
    this.#plugin?.tellOfSettings();
  }

  get plugin(): Plugin {
    if (!this.#plugin) throw new Error("The plugin isn't running");
    return this.#plugin;
  }

  // Without the plugin, nobody hears of it.
  emit<Name extends keyof PluginHooks>(name: Name, payload: PluginHookPayload<Name>, ...by: By): void {
    this.#plugin?.emit(name, payload, ...by);
  }

  async before<Name extends keyof PluginHookRequests>(
    name: Name,
    request: PluginHookRequests[Name],
    ...by: By
  ): Promise<PluginHookRequests[Name]> {
    return this.#plugin ? this.#plugin.before(name, request, ...by) : request;
  }

  async admitMessage(...message: Parameters<Plugin["admitMessage"]>): Promise<void> {
    await this.#plugin?.admitMessage(...message);
  }

  // What the plugin's call waits for. The end of its process ends the call too, but not what Paseo does for it.
  untilPluginStops<Value>(value: Value | Promise<Value>): Promise<Value> {
    return Promise.race([value, this.#pluginStops.promise]);
  }

  untilRestart<Value>(value: Value | Promise<Value>): Promise<Value> {
    return Promise.race([value, this.#restarts.promise]);
  }

  workspace(id: string): Workspace {
    const workspace = this.workspaces.find((known) => known.id === id);
    if (!workspace) throw new Error(`Workspace ${id} is not active or has no available directory`);
    return workspace;
  }

  addWorktree(parentWorkspaceId: string, branch: string, { exists = false } = {}): Workspace {
    const directory = path.join(this.dataDir, "worktrees", branch);
    git(
      this.workspace(parentWorkspaceId).directory,
      "worktree",
      "add",
      "--quiet",
      directory,
      ...(exists ? [] : ["-b"]),
      branch,
    );
    const createdAt = new Date().toISOString();
    const workspace = { id: `wks_${branch}`, directory, name: branch, parentWorkspaceId, isWorktree: true, createdAt };
    this.workspaces.push(workspace);
    return workspace;
  }

  // The human presses Create on the New workspace screen. A hook that throws leaves no workspace. A first message that is
  // denied leaves one without an agent, and `error` is what the human then reads in the draft chat.
  async createWorkspace(message: FirstMessage): Promise<{ workspace: Workspace; error?: string }> {
    const { prompt, images, attachments, isProjectless, isNewWorktree, isForTerminal, from = human, source } = message;
    const [project] = this.workspaces;
    if (!project) throw new Error("There is no project");
    const { directory } = project;
    const inProject: CreateRequest["source"] = isNewWorktree
      ? { kind: "worktree", cwd: directory }
      : { kind: "directory", path: directory };
    const forHook: CreateRequest = {
      source: isProjectless ? { kind: "managed_directory" } : inProject,
      ...(!isForTerminal && {
        agent: {
          config: { provider: "fake", model: "large", cwd: directory },
          labels: {},
          initialPrompt: prompt,
          images,
          attachments,
        },
      }),
      firstAgentContext: { prompt: prompt.trim() || undefined, attachments },
    };
    const origin = source === "agent" ? { agentId: "somebody's agent" } : {};
    const request = await this.before("workspace.create.before", forHook, from, origin);
    // Paseo names it after the first line, until a model has found a better name for the same text.
    const name = request.firstAgentContext?.prompt?.trim().split("\n")[0]?.trim().slice(0, 60);
    const id = `wks_${this.workspaces.length + 1}`;
    const workspace: Workspace = isNewWorktree
      ? this.addWorktree(project.id, `new-${id}`)
      : { id, directory, isProjectless };
    if (isNewWorktree) delete workspace.parentWorkspaceId;
    else this.workspaces.push(workspace);
    workspace.metadata = request.metadata;
    if (name) workspace.name = name;
    if (isForTerminal) return { workspace };
    try {
      // The hook has no say in what the agent gets.
      await this.startAgent(workspace.id, prompt.trim(), { from, source });
      return { workspace };
    } catch (error) {
      return { workspace, error: reasonOf(error) };
    }
  }

  // The human starts an ordinary agent, unless it is `from` somebody else. Rejects when its first prompt is denied.
  async startAgent(workspaceId: string, prompt: string, { from = human, source }: Sender = {}): Promise<Agent> {
    const options = { config: { provider: "fake/large" }, prompt };
    const { id } = await createAgent(this, workspaceId, options, { from, source });
    const agent = this.agents.find((known) => known.id === id);
    if (!agent) throw new Error(`Paseo has no agent ${id}`);
    return agent;
  }

  // With `force` as when the human archives it in spite of the warnings.
  async archiveWorkspace(id: string, { force = false } = {}): Promise<Archived> {
    const workspace = this.workspace(id);
    const { directory, isWorktree = false, name = id } = workspace;
    const rootOf = (one: Workspace) => one.root ?? one.directory;
    const root = rootOf(workspace);
    const forHooks = {
      id,
      projectId: "project-1",
      cwd: directory,
      name,
      archivedAt: null,
      untrusted: false,
      metadata: { ...workspace.metadata },
    };
    this.duringArchive?.(workspace, "before checks");
    const warnings: NonNullable<Archived["warnings"]> = force ? [] : await this.plugin.archiveWarnings(forHooks);
    const isShared = this.workspaces.some((other) => other !== workspace && rootOf(other) === root);
    if (!force) {
      const running = this.agents.filter(({ workspaceId, snapshot }) => {
        return workspaceId === id && snapshot.status === "running";
      }).length;
      if (running > 0) warnings.push({ code: "agents.running", message: `${running} agents are still running` });
      if (isWorktree && !isShared && git(root, "status", "--porcelain") !== "") {
        warnings.push({ code: "worktree.uncommitted_changes", message: "Files have uncommitted changes" });
      }
    }
    if (warnings.length > 0) {
      return { archivedAt: null, error: warnings.map(({ message }) => message).join(" "), warnings };
    }
    workspace.archivingAt = new Date().toISOString();
    // Their child agents in other workspaces stay as they are.
    for (const agent of this.agents) if (agent.workspaceId === id) agent.archive({ withWorkspace: true });
    // Paseo tells of the agents a moment earlier.
    await new Promise(setImmediate);
    await this.archiveTakes;
    delete workspace.archivingAt;
    this.workspaces.splice(this.workspaces.indexOf(workspace), 1);
    const archivedAt = new Date().toISOString();
    this.emit("workspace.archive.after", { workspace: { ...forHooks, archivedAt } });
    await this.teardownTakes;
    this.duringArchive?.(workspace, "before deletion");
    if (isWorktree && !isShared) {
      const leftBehind = (reason: string) => ({ archivedAt, error: null, directoryLeftBehind: { path: root, reason } });
      if (this.teardownFails) return leftBehind(this.teardownFails);
      const remove = (...options: string[]) => git(root, "worktree", "remove", ...options, root);
      try {
        try {
          remove(...(force ? ["--force"] : []));
        } catch (error) {
          // Git refuses this also for a clean submodule.
          if (!String(error).includes("containing submodules")) throw error;
          remove("--force");
        }
      } catch (error) {
        return leftBehind(String(error));
      }
    }
    return { archivedAt, error: null };
  }

  // Its agents come back with it, those in other workspaces don't.
  restoreWorkspace(workspace: Workspace): void {
    this.workspaces.push(workspace);
    for (const agent of this.agents) if (agent.workspaceId === workspace.id) agent.unarchive();
  }

  readonly api: Api = only<Api>("paseo", {
    agents: only<Api["agents"]>("agents", {
      ref: (agent) => agentHandle(this, typeof agent === "string" ? agent : agent.id, own),
      subscribe: (listener) => {
        this.#agentListeners.add(listener);
        return () => this.#agentListeners.delete(listener);
      },
      list: (async ({ subscribe, filter, sort } = {}) => {
        const { workspaceId } = filter ?? {};
        if (workspaceId && filter?.includeBackground && !subscribe) {
          const found = this.agents.filter((agent) => agent.workspaceId === workspaceId && !agent.snapshot.archivedAt);
          return { entries: found.map(({ snapshot }) => ({ agent: snapshot, project: null })) };
        }
        if (!filter?.includeBackground || !filter.includeArchived) {
          throw new Error("The stand-in for Paseo only lists hidden and archived agents together with the others");
        }
        if (subscribe) {
          // Only this makes Paseo send anything to the listeners above, and only what fits the filter.
          this.#tellsOfAgents = true;
          return {};
        }
        if (this.cannotList) throw new Error(this.cannotList);
        if (sort?.[0]?.key !== "created_at") throw new Error("The stand-in for Paseo only lists agents by their age");
        const labels = Object.entries(filter.labels ?? {});
        const agents = this.agents
          .map((agent) => agent.snapshot)
          .filter((agent) => labels.every(([name, value]) => agent.labels[name] === value));
        return { entries: agents.map((agent) => ({ agent, project: null })) };
      }) as Api["agents"]["list"],
    }),
    workspaces: only<Api["workspaces"]>("workspaces", {
      list: (async ({ filter } = {}) => {
        const { cwd, includeBackground } = filter ?? {};
        if (!includeBackground) throw new Error("The stand-in for Paseo only lists hidden workspaces with the others");
        const inside = this.workspaces.filter(({ directory }) => !cwd || `${directory}/`.startsWith(`${cwd}/`));
        return {
          entries: inside.map(({ id, createdAt, parentWorkspaceId }) => ({ id, createdAt, parentWorkspaceId })),
        };
      }) as Api["workspaces"]["list"],
      ref: (workspace) => {
        const id = typeof workspace === "string" ? workspace : workspace.id;
        let directory: string | null = null;
        return only<ReturnType<Api["workspaces"]["ref"]>>("workspace", {
          id,
          // Empty until the first `refresh`, as in Paseo.
          get directory() {
            return directory;
          },
          refresh: async () => {
            const known = this.workspaces.find((workspace) => workspace.id === id && !workspace.isProjectless);
            directory = known?.directory ?? null;
            if (!known) return null;
            return only<Refreshed>("workspace descriptor", {
              id,
              name: known.name ?? id,
              workspaceDirectory: known.directory,
              parentWorkspaceId: known.parentWorkspaceId,
              createdAt: known.createdAt,
              archivingAt: known.archivingAt ?? null,
              metadata: { ...known.metadata },
              worktreeSlug: known.isWorktree ? path.basename(known.directory) : undefined,
            });
          },
          setTitle: async (title) => {
            await this.renameTakes;
            if (this.cannotRename) throw new Error(this.cannotRename);
            const known = this.workspaces.find((workspace) => workspace.id === id);
            if (!known) throw new Error("Workspace not found");
            // Without a title, Paseo shows a name that it derives.
            const trimmed = title?.trim() || null;
            if (trimmed === null) delete known.name;
            else known.name = trimmed;
            return { title: trimmed };
          },
          // `null` removes a key.
          setMetadata: async (patch) => {
            const known = this.workspace(id);
            const all = Object.entries({ ...known.metadata, ...patch });
            known.metadata = Object.fromEntries(all.filter(([, value]) => value !== null));
          },
          archive: async (options) => {
            if (options && typeof options === "object" && options.force) throw new Error("The plugin never forces it");
            // Paseo goes on with it when the plugin stops.
            const archived = await this.untilPluginStops(this.archiveWorkspace(id));
            return { requestId: "request-1", workspaceId: id, ...archived };
          },
          agents: { create: (options) => this.untilPluginStops(createAgent(this, this.workspace(id).id, options)) },
        });
      },
    }),
    providers: only<Api["providers"]>("providers", {
      waitForReady: async ({ timeoutMs = 60_000 } = {}) => {
        await this.#untilReady(timeoutMs);
        if (this.providersLate) throw new Error(this.providersLate);
        return {
          entries: structuredClone(this.providers),
          generatedAt: new Date().toISOString(),
          requestId: "request-1",
        };
      },
    }),
    config: only<Api["config"]>("config", {
      get: async () => ({ requestId: "request-1", config: only<Config>("config", structuredClone(this.config)) }),
    }),
  });

  async #untilReady(timeoutMs: number): Promise<void> {
    if (!this.providersTake) return;
    let timer: NodeJS.Timeout | undefined;
    const isLate = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Timed out waiting for provider discovery")), timeoutMs);
    });
    await Promise.race([this.providersTake, isLate]).finally(() => clearTimeout(timer));
  }

  // The same client for another account, which the messages sent through it come from.
  apiOf(account: PluginAccount): Api {
    const agents = only<Api["agents"]>("agents", {
      ...this.api.agents,
      ref: (agent) => agentHandle(this, typeof agent === "string" ? agent : agent.id, account),
    });
    return only<Api>("paseo", { ...this.api, agents });
  }

  // Comes later than the hook that goes with it.
  tellOfAgent(agent: Agent): void {
    if (!this.#tellsOfAgents || this.tellsLate) return;
    const agentSnapshot = agent.snapshot;
    const tell = () => {
      for (const listener of this.#agentListeners) {
        listener(only<Parameters<typeof listener>[0]>("agent update", { kind: "upsert", agent: agentSnapshot }));
      }
    };
    if (this.newsTakes) void this.newsTakes.then(tell);
    else queueMicrotask(tell);
  }

  notify(notification: Notification): Awaited<ReturnType<PluginServerContext["notifications"]["send"]>> {
    if (this.tooManyNotifications) return { status: "rate_limited" };
    this.notifications.push(notification);
    return { status: "sent", notificationId: crypto.randomUUID() };
  }

  // The plugin starts agents without letting its caller wait for them.
  async waitForAgent(title: string): Promise<Agent> {
    return vi.waitFor(
      () => {
        const agent = this.agents.findLast(({ created }) => created.title === title);
        if (!agent) throw new Error(`The plugin started no agent "${title}"`);
        return agent;
      },
      // As long as a poll may take. Vitest has no setting for this one.
      { timeout: 15_000 },
    );
  }

  // Between the plugin's start and its first hook, `unheard` happens.
  async startPlugin(unheard?: () => unknown): Promise<void> {
    this.#pluginStops = failure();
    const plugin = await Plugin.start(this);
    // Paseo calls the hooks only a moment after the entry has returned.
    await new Promise((resolve) => setTimeout(resolve, 5));
    unheard?.();
    this.#plugin = plugin;
  }

  // A reload or an update: agents stay, and Paseo asks again what the plugin adds to each. `meanwhile` happens without
  // the plugin.
  async reloadPlugin(meanwhile?: () => unknown, unheard?: () => unknown): Promise<void> {
    await this.stopPlugin();
    await meanwhile?.();
    await this.startPlugin(unheard);
    for (const agent of this.agents) await agent.open("refresh");
  }

  // Paseo itself starts again, and keeps its data. It continues the agents whose turn this cut off only if its own
  // setting says so.
  async restart(meanwhile?: () => unknown): Promise<void> {
    // It goes by the setting that it has when it stops.
    const continues = this.config.resumeOnStartup;
    const cutOff = this.agents.filter(({ isInTurn }) => isInTurn);
    // It creates no agent any more, and says so to the plugin, which still runs.
    this.#restarts.reject(new Error("Agent manager is shutting down"));
    this.#restarts = failure();
    this.agents.forEach((agent) => agent.close());
    await this.stopPlugin();
    const restoreWork = this.agents.map((agent) => agent.forgetWork());
    await meanwhile?.();
    await this.startPlugin();
    for (const agent of this.agents) await agent.open("resume");
    restoreWork.forEach((restore) => restore());
    if (continues) cutOff.forEach((agent) => agent.resume());
  }

  async stopPlugin(): Promise<void> {
    // The plugin is done with what it was told before.
    await new Promise(setImmediate);
    await this.#plugin?.stop();
    this.#pluginStops.reject(new Error("Daemon client is disposed"));
    // The plugin can still react to that before its process ends.
    await new Promise(setImmediate);
    this.#agentListeners.clear();
    this.#tellsOfAgents = false;
    this.#plugin = undefined;
  }
}
