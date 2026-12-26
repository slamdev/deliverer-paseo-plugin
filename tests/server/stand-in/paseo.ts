import { execFileSync } from "node:child_process";
import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { vi } from "vitest";
import { type Agent, agentHandle, createAgent } from "./agents";
import { only } from "../../only";
import { Plugin } from "./plugin";

type Api = PluginServerContext["paseo"];
type Providers = Awaited<ReturnType<Api["providers"]["waitForReady"]>>["entries"];
type Refreshed = Awaited<ReturnType<ReturnType<Api["workspaces"]["ref"]>["refresh"]>>;
type Config = Awaited<ReturnType<Api["config"]["get"]>>["config"];

type Notification = Parameters<PluginServerContext["notifications"]["send"]>[0];

type Archived = Pick<
  Awaited<ReturnType<ReturnType<Api["workspaces"]["ref"]>["archive"]>>,
  "archivedAt" | "error" | "warnings"
>;

export interface Workspace {
  id: string;
  directory: string;
  name?: string;
  // Of the agent that created it. A human's has none.
  parentWorkspaceId?: string;
  // Whether Paseo created its folder, and so deletes it when the workspace is archived.
  isWorktree?: boolean;
  createdAt?: string;
}

const git = (folder: string, ...args: string[]) =>
  execFileSync("git", ["-C", folder, ...args], { encoding: "utf8", stdio: "pipe" });

const modes = [
  { id: "default", label: "Always Ask" },
  { id: "auto", label: "Auto" },
];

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
    { provider: "plain", label: "Plain", status: "ready", enabled: true },
  ];
  // Why it does not say so, for example because one of them did not answer in time.
  providersLate: string | undefined;
  // The parts of Paseo's own configuration that the plugin reads.
  config: Partial<Config> = {
    tools: { enabled: true, groups: { orchestration: true, schedules: true, changeRequests: true, browser: false } },
    providers: {},
  };
  // Why no agent can start, for example because its provider's program is missing.
  cannotStart: string | undefined;
  // What a new agent waits for before it runs.
  createTakes: Promise<void> | undefined;
  // What the plugin's call fails with although the agent has started, for example after its time limit.
  answerLost: string | undefined;
  // Why no message reaches an agent.
  cannotSend: string | undefined;
  // Why no agent's turn can be cancelled.
  cannotStop: string | undefined;
  // Why Paseo gives no list of agents.
  cannotList: string | undefined;
  // What a message waits for before it reaches its agent or fails.
  sendTakes: Promise<void> | undefined;
  // What an agent does right after it was stopped.
  afterCancel: ((agent: Agent) => void) | undefined;
  // What happens to a workspace that is being archived: before Paseo looks at it, or before it deletes its folder.
  duringArchive: ((workspace: Workspace, moment: "before checks" | "before deletion") => void) | undefined;
  // Whether the plugin has sent so many notifications that Paseo drops the next ones.
  tooManyNotifications = false;
  // What reached the human, in order.
  readonly notifications: Notification[] = [];
  #plugin: Plugin | undefined;
  // What the plugin does with news of agents, once it has also asked for them.
  readonly #agentListeners = new Set<Parameters<Api["agents"]["subscribe"]>[0]>();
  #tellsOfAgents = false;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  // What the settings screen has stored. The plugin hears of a change.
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

  // With `force` as when the human archives it in spite of the warnings.
  async archiveWorkspace(id: string, { force = false } = {}): Promise<Archived> {
    const workspace = this.workspace(id);
    const { directory, isWorktree = false, name = id } = workspace;
    const forHooks = {
      id,
      projectId: "project-1",
      cwd: directory,
      name,
      archivedAt: null,
      untrusted: false,
      metadata: {},
    };
    this.duringArchive?.(workspace, "before checks");
    const warnings: NonNullable<Archived["warnings"]> = force ? [] : await this.plugin.archiveWarnings(forHooks);
    const isShared = this.workspaces.some((other) => other !== workspace && other.directory === directory);
    if (!force) {
      const running = this.agents.filter(({ workspaceId, snapshot }) => {
        return workspaceId === id && snapshot.status === "running";
      }).length;
      if (running > 0) warnings.push({ code: "agents.running", message: `${running} agents are still running` });
      if (isWorktree && !isShared && git(directory, "status", "--porcelain") !== "") {
        warnings.push({ code: "worktree.uncommitted_changes", message: "Files have uncommitted changes" });
      }
    }
    if (warnings.length > 0) {
      return { archivedAt: null, error: warnings.map(({ message }) => message).join(" "), warnings };
    }
    // Their child agents go with them, in whatever workspace these work.
    let gone = this.agents.filter(({ workspaceId }) => workspaceId === id);
    while (gone.length > 0) {
      const ids = gone.map((agent) => agent.id);
      gone.forEach((agent) => agent.archive({ withWorkspace: true }));
      gone = this.agents.filter(({ forHooks: { parentAgentId } }) => ids.includes(parentAgentId ?? ""));
    }
    // Paseo tells of the agents a moment earlier.
    await new Promise(setImmediate);
    this.workspaces.splice(this.workspaces.indexOf(workspace), 1);
    const archivedAt = new Date().toISOString();
    this.plugin.emit("workspace.archive.after", { workspace: { ...forHooks, archivedAt } });
    this.duringArchive?.(workspace, "before deletion");
    if (isWorktree && !isShared) {
      try {
        git(directory, "worktree", "remove", ...(force ? ["--force"] : []), directory);
      } catch {
        // Paseo leaves the folder behind then, and says so only in its log.
      }
    }
    return { archivedAt, error: null };
  }

  readonly api: Api = only<Api>("paseo", {
    agents: only<Api["agents"]>("agents", {
      ref: (agent) => agentHandle(this, typeof agent === "string" ? agent : agent.id),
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
        if (!cwd || !includeBackground) throw new Error("The stand-in for Paseo only lists all workspaces of a folder");
        const inside = this.workspaces.filter(({ directory }) => `${directory}/`.startsWith(`${cwd}/`));
        return { entries: inside.map(({ id, createdAt }) => ({ id, createdAt })) };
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
            const known = this.workspaces.find((workspace) => workspace.id === id);
            directory = known?.directory ?? null;
            if (!known) return null;
            return only<NonNullable<Refreshed>>("workspace descriptor", {
              id,
              name: known.name ?? id,
              workspaceDirectory: known.directory,
              parentWorkspaceId: known.parentWorkspaceId,
              createdAt: known.createdAt,
              worktreeSlug: known.isWorktree ? path.basename(known.directory) : undefined,
            });
          },
          archive: async (options) => {
            if (options && typeof options === "object" && options.force) throw new Error("The plugin never forces it");
            return { requestId: "request-1", workspaceId: id, ...(await this.archiveWorkspace(id)) };
          },
          agents: { create: (options) => createAgent(this, this.workspace(id).id, options) },
        });
      },
    }),
    providers: only<Api["providers"]>("providers", {
      waitForReady: async () => {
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

  // Comes later than the hook that goes with it.
  tellOfAgent(agent: Agent): void {
    if (!this.#tellsOfAgents) return;
    const agentSnapshot = agent.snapshot;
    queueMicrotask(() => {
      for (const listener of this.#agentListeners) {
        listener(only<Parameters<typeof listener>[0]>("agent update", { kind: "upsert", agent: agentSnapshot }));
      }
    });
  }

  notify(notification: Notification): Awaited<ReturnType<PluginServerContext["notifications"]["send"]>> {
    if (this.tooManyNotifications) return { status: "rate_limited" };
    this.notifications.push(notification);
    return { status: "sent", notificationId: crypto.randomUUID() };
  }

  // The plugin starts agents without letting its caller wait for them.
  async waitForAgent(title: string): Promise<Agent> {
    return vi.waitFor(() => {
      const agent = this.agents.findLast(({ created }) => created.title === title);
      if (!agent) throw new Error(`The plugin started no agent "${title}"`);
      return agent;
    });
  }

  async startPlugin(): Promise<void> {
    this.#plugin = await Plugin.start(this);
  }

  // A reload or an update: agents stay, and Paseo asks again what the plugin adds to each.
  async reloadPlugin(): Promise<void> {
    await this.stopPlugin();
    await this.startPlugin();
    for (const agent of this.agents) await agent.open("refresh");
  }

  async stopPlugin(): Promise<void> {
    await this.#plugin?.stop();
    this.#agentListeners.clear();
    this.#tellsOfAgents = false;
    this.#plugin = undefined;
  }
}
