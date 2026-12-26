import type { PluginServerContext } from "@getpaseo/plugin/server";
import { vi } from "vitest";
import { type Agent, agentHandle, createAgent } from "./agents";
import { only } from "../../only";
import { Plugin } from "./plugin";

type Api = PluginServerContext["paseo"];

interface Workspace {
  id: string;
  directory: string;
}

// Stands in for Paseo's daemon. It outlives the plugin's process, as Paseo does.
export class Paseo {
  readonly dataDir: string;
  readonly workspaces: Workspace[] = [];
  // In the order they were created.
  readonly agents: Agent[] = [];
  // What the settings screen has stored.
  settings: unknown = {};
  // Why no agent can start, for example because its provider's program is missing.
  cannotStart: string | undefined;
  // What the plugin's call fails with although the agent has started, for example after its time limit.
  answerLost: string | undefined;
  // Why no message reaches an agent.
  cannotSend: string | undefined;
  #plugin: Plugin | undefined;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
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
    }),
    workspaces: only<Api["workspaces"]>("workspaces", {
      ref: (workspace) => {
        const id = typeof workspace === "string" ? workspace : workspace.id;
        return only<ReturnType<Api["workspaces"]["ref"]>>("workspace", {
          id,
          agents: { create: (options) => createAgent(this, this.workspace(id).id, options) },
        });
      },
    }),
  });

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
    this.#plugin = undefined;
  }
}
