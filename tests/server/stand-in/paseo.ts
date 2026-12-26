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

interface Workspace {
  id: string;
  directory: string;
}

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

  readonly api: Api = only<Api>("paseo", {
    agents: only<Api["agents"]>("agents", {
      ref: (agent) => agentHandle(this, typeof agent === "string" ? agent : agent.id),
      subscribe: (listener) => {
        this.#agentListeners.add(listener);
        return () => this.#agentListeners.delete(listener);
      },
      list: (async ({ subscribe, filter, sort } = {}) => {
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
            return known ? only<NonNullable<Refreshed>>("workspace descriptor", { id }) : null;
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

  // With its agents, which Paseo archives first and tells of a moment earlier.
  async archiveWorkspace(id: string): Promise<void> {
    const { directory: cwd } = this.workspace(id);
    for (const agent of this.agents) if (agent.workspaceId === id) agent.archive({ withWorkspace: true });
    await new Promise(setImmediate);
    this.plugin.emit("workspace.archive.after", {
      workspace: {
        id,
        cwd,
        projectId: null,
        name: null,
        archivedAt: new Date(0).toISOString(),
        untrusted: false,
        metadata: {},
      },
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
