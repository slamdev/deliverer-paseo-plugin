import { isDeepStrictEqual } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RunStore } from "./run-store";

type Paseo = PluginServerContext["paseo"];
type Snapshot = NonNullable<Awaited<ReturnType<ReturnType<Paseo["agents"]["ref"]>["refresh"]>>>["agent"];

// What Paseo says about an agent now, as far as a state depends on it.
export interface Seen {
  // Also when the next turn follows the last one at once, for example for a message that waited.
  inTurn: boolean;
  // The ids of its open permission prompts.
  prompts: string[];
  waitsForAgents: boolean;
  // Also for a pull request that it watches.
  waitsForCommands: boolean;
  // Archived or deleted.
  isGone: boolean;
}

const NOTHING: Seen = {
  inTurn: false,
  prompts: [],
  waitsForAgents: false,
  waitsForCommands: false,
  isGone: false,
};

function read(agent: Snapshot): Seen {
  const { status, nextTurnPending, pendingPermissions, backgroundWork, waitingOn = 0, archivedAt } = agent;
  // As Paseo counts them for `waitingOn`, which adds the agents.
  const commands = backgroundWork?.runningCount ?? backgroundWork?.count ?? 0;
  return {
    inTurn: status === "running" || nextTurnPending === true,
    prompts: pendingPermissions.map(({ id }) => id),
    waitsForAgents: waitingOn > commands,
    waitsForCommands: commands > 0,
    isGone: Boolean(archivedAt),
  };
}

// Never stored, so that it is also right after a restart.
export interface PaseoAgents {
  get(agentId: string): Seen;
  // Asks Paseo anew.
  look(agentId: string): Promise<Seen>;
  // Calls back when something about an agent has changed.
  subscribe(listener: (agentId: string) => void): () => void;
}

export async function watchPaseoAgents(paseo: Paseo, runs: RunStore): Promise<PaseoAgents> {
  const agents = new Map<string, Seen>();
  const listeners = new Set<(agentId: string) => void>();

  function note(agentId: string, seen: Seen): void {
    if (isDeepStrictEqual(agents.get(agentId), seen)) return;
    agents.set(agentId, seen);
    for (const listener of listeners) listener(agentId);
  }

  async function look(agentId: string): Promise<Seen> {
    const found = await paseo.agents.ref(agentId).refresh();
    const seen = found ? read(found.agent) : { ...NOTHING, isGone: true };
    note(agentId, seen);
    return seen;
  }

  paseo.agents.subscribe((update) => {
    if (update.kind === "upsert") note(update.agent.id, read(update.agent));
    else note(update.agentId, { ...NOTHING, isGone: true });
  });
  // Paseo sends the listener above nothing before this call. It then tells of every agent, and the list isn't needed.
  await paseo.agents.list({
    subscribe: {},
    filter: { includeBackground: true, includeArchived: true },
    page: { limit: 1 },
  });
  // A finished one only while it may still show the human something.
  const known = runs
    .all()
    .flatMap((run) => run.agents.filter(({ finished, told = [] }) => !finished || told.length > 0))
    .flatMap((agent) => [agent, ...agent.children])
    .filter(({ created }) => created);
  await Promise.all(known.map(({ id }) => look(id)));

  return {
    get: (agentId) => agents.get(agentId) ?? NOTHING,
    look,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
