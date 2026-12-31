import { isDeepStrictEqual } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Uses } from "../shared/run";
import { findAgent, findAnyAgent, type RunStore } from "./run-store";

type Paseo = PluginServerContext["paseo"];
type Snapshot = NonNullable<Awaited<ReturnType<ReturnType<Paseo["agents"]["ref"]>["refresh"]>>>["agent"];

// By the last ended turn that Paseo named together with a total.
interface BroughtBy {
  endedTurnId?: string;
  // Whether that one brought it, or else the turn after it while it ran.
  isOfEnded: boolean;
  // The end of a turn can be told only once the next one runs.
  isNextRunning: boolean;
}

// What Paseo says about an agent now, as far as a state or the stats depend on it.
export interface Seen {
  // Also when the next turn follows the last one at once, for example for a message that waited.
  inTurn: boolean;
  // The ids of its open permission prompts.
  prompts: string[];
  waitsForAgents: boolean;
  // Also for a pull request that it watches, and for subagents of its provider.
  waitsForCommands: boolean;
  // Whether something among those ends with Paseo. A watch doesn't. Known only while it is in no turn.
  runsCommand: boolean;
  // Whether subagents of its provider still work. Known only while it is in no turn.
  runsSubagents: boolean;
  // Stays through a turn, and for a while after the watch is gone.
  watchesPr: boolean;
  // Archived or deleted.
  isGone: boolean;
  // Whether its program runs no longer, as after every restart of Paseo.
  isClosed: boolean;
  // The id of its last turn that has ended. One that a restart cut off is not among them.
  endedTurnId?: string;
  // Why that turn failed.
  error?: string;
  uses?: Uses;
  // The highest running total of its session, in US dollars, that Paseo has told since the plugin started.
  cost?: number;
  broughtBy?: BroughtBy;
  // Whether a total has come in below the highest one since then, stored ones included. Its session counts anew.
  costFell?: true;
  // The id of the last ended turn after which a snapshot had a total, which can be a repetition of an older one.
  totalAfter?: string;
}

// Whether the turn with this id brought a total. Where it completed, one that is the same as before counts too: Paseo
// doesn't tell a turn that cost nothing from one that brought none, and the first is the likelier.
export const hasBroughtTotal = ({ broughtBy, totalAfter }: Seen, turnId: string | undefined, isCompleted: boolean) =>
  turnId !== undefined &&
  ((broughtBy?.isOfEnded && broughtBy.endedTurnId === turnId) || (isCompleted && totalAfter === turnId));

const NOTHING: Seen = {
  inTurn: false,
  prompts: [],
  waitsForAgents: false,
  waitsForCommands: false,
  runsCommand: false,
  runsSubagents: false,
  watchesPr: false,
  isGone: false,
  isClosed: false,
};

const GONE: Seen = { ...NOTHING, isGone: true };

// How Paseo's ids of what an agent waits for begin where that is a pull request.
const WATCH = "daemon:change-request-watch:";

// The same for all that Paseo itself looks after, which outlives the agent's program and a restart of Paseo.
const OF_PASEO = ["daemon:", "heartbeat:"];

// Paseo takes a watch away when the pull request is merged or closed. It tells the agent up to 30 seconds later, holds
// that back for 2 to 10 more, and may have to start the agent's program first. After a restart it brings the watches back
// only once all plugins have started.
const WATCH_NEWS_TAKES_MS = 60_000;

// Paseo tells nothing when a subagent of a provider ends, unless that starts a turn. Following them would also bring
// every word that they write.
const LOOK_AGAIN_MS = 60_000;

function readUses({ provider, model, runtimeInfo, effectiveThinkingOptionId: thinking }: Snapshot): Uses {
  // The configured one can be missing or another name of the one that runs.
  const running = runtimeInfo?.model ?? model;
  return { provider, ...(running && { model: running }), ...(thinking && { thinking }) };
}

function read(agent: Snapshot): Seen {
  const { status, nextTurnPending, pendingPermissions, backgroundWork, waitingOn = 0, archivedAt } = agent;
  // As Paseo counts them for `waitingOn`, which adds the agents.
  const commands = backgroundWork?.runningCount ?? backgroundWork?.count ?? 0;
  return {
    inTurn: status === "running" || nextTurnPending === true,
    prompts: pendingPermissions.map(({ id }) => id),
    waitsForAgents: waitingOn > commands,
    waitsForCommands: commands > 0,
    runsCommand: false,
    runsSubagents: false,
    watchesPr: false,
    isGone: Boolean(archivedAt),
    isClosed: status === "closed",
    ...(agent.lastSettledTurnId && { endedTurnId: agent.lastSettledTurnId }),
    ...(agent.lastError && { error: agent.lastError }),
    uses: readUses(agent),
  };
}

// Every agent with these labels, in the order they were created.
export async function listByLabels(paseo: Paseo, labels: Record<string, string>) {
  const { entries } = await paseo.agents.list({
    filter: { labels, includeBackground: true, includeArchived: true },
    sort: [{ key: "created_at", direction: "asc" }],
    // The most that Paseo gives at once.
    page: { limit: 200 },
  });
  return entries.map(({ agent }) => agent);
}

// Never stored, so that it is also right after a restart.
export interface PaseoAgents {
  get(agentId: string): Seen;
  // Whether Paseo was asked about it or has told of it.
  knows(agentId: string): boolean;
  // Asks Paseo anew.
  look(agentId: string): Promise<Seen>;
  // Calls back when something about an agent has changed.
  subscribe(listener: (agentId: string) => void): () => void;
}

export async function watchPaseoAgents(paseo: Paseo, runs: RunStore): Promise<PaseoAgents> {
  const agents = new Map<string, Seen>();
  const listeners = new Set<(agentId: string) => void>();
  // The highest total of each agent, and the moment of the snapshot that brought it.
  const highestCosts = new Map<string, { dollars: number; toldAt: number; broughtBy?: BroughtBy }>();
  // The agents with a lower total after that.
  const costsFell = new Set<string>();
  // The ended turn that the last snapshot of each agent named, and the one that the last snapshot with a total did.
  const endedTurns = new Map<string, string | null | undefined>();
  const totalsAfter = new Map<string, string>();
  // The agents whose watch is gone and who have not heard why.
  const unheard = new Map<string, NodeJS.Timeout>();
  // The agents that are looked at again, because nothing else may tell of them.
  const later = new Map<string, NodeJS.Timeout>();

  // At once, because a later snapshot can lack the figure and overtake this one. An answer of Paseo and its news can each
  // hold an older figure than the other that came first, so only a lower one from a later snapshot is a fall. That moment
  // never goes back, but can stay the same while the figure rises.
  function noteCost({ id, lastUsage, updatedAt, status, lastSettledTurnId }: Snapshot): void {
    // The first news of an end can come only once the next turn runs, and the figure in it is still that of the ended one.
    const isFirstOfEnd = lastSettledTurnId !== endedTurns.get(id);
    endedTurns.set(id, lastSettledTurnId);
    const { totalCostUsd = 0 } = lastUsage ?? {};
    if (totalCostUsd <= 0) return;
    if (lastSettledTurnId) totalsAfter.set(id, lastSettledTurnId);
    const toldAt = Date.parse(updatedAt);
    const told = highestCosts.get(id) ?? { dollars: 0, toldAt: 0 };
    const stored = findAnyAgent(runs.findByAgent(id), id)?.cost ?? 0;
    // What is stored beyond that is from before the plugin started, and so older than any snapshot.
    const highest = stored > told.dollars ? { dollars: stored, toldAt: 0 } : told;
    if (totalCostUsd > highest.dollars) {
      const isRunning = status === "running";
      const broughtBy = {
        ...(lastSettledTurnId && { endedTurnId: lastSettledTurnId }),
        isOfEnded: Boolean(lastSettledTurnId) && (!isRunning || isFirstOfEnd),
        isNextRunning: isRunning,
      };
      highestCosts.set(id, { dollars: totalCostUsd, toldAt, broughtBy });
    } else if (totalCostUsd < highest.dollars && toldAt > highest.toldAt) costsFell.add(id);
  }

  function lookLater(agentId: string): void {
    clearTimeout(later.get(agentId));
    later.set(agentId, setTimeout(() => lookUntilSeen(agentId), LOOK_AGAIN_MS).unref());
  }

  function lookUntilSeen(agentId: string): void {
    look(agentId).catch((error: unknown) => {
      console.error(`Could not look at agent ${agentId}:`, error);
      lookLater(agentId);
    });
  }

  // Counts them as watching until a turn tells them.
  function holdWatch(agentId: string, seen: Seen): Seen {
    const last = agents.get(agentId);
    const watched = (last ?? findAgent(runs.findByAgent(agentId), agentId))?.watchesPr;
    if (!watched || seen.watchesPr || seen.inTurn || seen.isGone) {
      // The news either began this turn, or waited for the end of the one before.
      const isNext = last?.inTurn && last.endedTurnId !== seen.endedTurnId && !seen.waitsForCommands;
      const hasHeard = unheard.has(agentId) || isNext;
      clearTimeout(unheard.get(agentId));
      unheard.delete(agentId);
      return watched && seen.inTurn && !hasHeard ? { ...seen, watchesPr: true } : seen;
    }
    const held = { ...seen, waitsForCommands: true, watchesPr: true };
    if (!unheard.has(agentId)) {
      const giveUp = () => {
        agents.set(agentId, { ...held, watchesPr: false });
        lookUntilSeen(agentId);
      };
      unheard.set(agentId, setTimeout(giveUp, WATCH_NEWS_TAKES_MS).unref());
    }
    return held;
  }

  function note(agentId: string, news: Seen): void {
    const seen = holdWatch(agentId, news);
    if (seen.runsSubagents) lookLater(agentId);
    tell(agentId, seen);
  }

  function tell(agentId: string, news: Seen): void {
    const { dollars: cost, broughtBy } = highestCosts.get(agentId) ?? {};
    const totalAfter = totalsAfter.get(agentId);
    const seen: Seen = {
      ...news,
      ...(cost !== undefined && { cost }),
      ...(broughtBy && { broughtBy }),
      ...(totalAfter && { totalAfter }),
      ...(costsFell.has(agentId) && { costFell: true }),
    };
    if (isDeepStrictEqual(agents.get(agentId), seen)) return;
    agents.set(agentId, seen);
    for (const listener of listeners) listener(agentId);
  }

  // Asks for what the snapshot leaves out: what an agent waits for, and whether that includes subagents of its provider.
  async function complete(agentId: string, seen: Seen): Promise<Seen> {
    if (seen.inTurn || seen.isGone || !runs.findByAgent(agentId)) return seen;
    const agent = paseo.agents.ref(agentId);
    const [items, subagents] = await Promise.all([
      seen.waitsForCommands ? agent.backgroundWork.list() : [],
      // They end with its program.
      seen.isClosed ? [] : agent.providerSubagents.list().then((found) => found.subagents),
    ]);
    const watchesPr = items.some(({ id }) => id.startsWith(WATCH));
    const runsSubagents = subagents.some(({ status }) => status === "running");
    const endsWithPaseo = ({ id }: { id: string }) => !OF_PASEO.some((start) => id.startsWith(start));
    return {
      ...seen,
      waitsForCommands: seen.waitsForCommands || runsSubagents,
      runsCommand: runsSubagents || items.some(endsWithPaseo),
      runsSubagents,
      watchesPr,
    };
  }

  // Which reading of an agent was noted last, by when it began. An answer can take longer than newer news.
  const noted = new Map<string, number>();
  let readings = 0;
  // Paseo waits for nobody who listens.
  const takeNews = (agentId: string, reading: () => Seen | Promise<Seen>) =>
    void take(agentId, reading).catch((error: unknown) =>
      console.error(`Could not note what Paseo told of agent ${agentId}:`, error),
    );
  async function take(agentId: string, reading: () => Seen | Promise<Seen>): Promise<void> {
    const number = ++readings;
    const seen = await reading();
    if ((noted.get(agentId) ?? 0) > number) {
      // Its cost still counts.
      const newer = agents.get(agentId);
      if (newer) tell(agentId, newer);
      return;
    }
    noted.set(agentId, number);
    note(agentId, seen);
  }

  async function look(agentId: string): Promise<Seen> {
    await take(agentId, async () => {
      const found = await paseo.agents.ref(agentId).refresh();
      if (!found) return GONE;
      noteCost(found.agent);
      return complete(agentId, read(found.agent));
    });
    return agents.get(agentId) ?? NOTHING;
  }

  paseo.agents.subscribe((update) => {
    if (update.kind !== "upsert") {
      takeNews(update.agentId, () => GONE);
      return;
    }
    const { id } = update.agent;
    noteCost(update.agent);
    const seen = read(update.agent);
    takeNews(id, () =>
      complete(id, seen).catch((error: unknown) => {
        console.error(`Could not ask what agent ${id} waits for:`, error);
        return seen;
      }),
    );
  });
  // Paseo sends the listener above nothing before this call. It then tells of every agent, and the list isn't needed.
  await paseo.agents.list({
    subscribe: {},
    filter: { includeBackground: true, includeArchived: true },
    page: { limit: 1 },
  });
  // A finished one only while it may still show the human something, or answers them. The state of one that was cancelled
  // depends on whether it was archived.
  const known = runs
    .all()
    .flatMap((run) => run.agents)
    .flatMap((agent) => {
      const isDone = agent.finished && !agent.told?.length && !agent.openAnswer;
      return [agent, ...agent.children].filter(
        (one) => !isDone || one.inTurn || one.sending?.length || one.lastTurn?.kind === "canceled",
      );
    });
  // One that Paseo can't look up is no reason for the others to go without the plugin.
  await Promise.all(
    known.map(({ id }) => look(id).catch((error: unknown) => console.error(`Could not look at agent ${id}:`, error))),
  );

  return {
    get: (agentId) => agents.get(agentId) ?? NOTHING,
    knows: (agentId) => agents.has(agentId),
    look,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
