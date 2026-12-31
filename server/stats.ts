import { isDeepStrictEqual } from "node:util";
import type { Cost, RunView, StatsView, StatsWithUsesView, Uses } from "../shared/run";
import { PHASE_NAMES, PHASES } from "../shared/stages";
import { type AnyAgent, type StoredAgent, type StoredChild, type StoredRun, withChildren } from "./run-store";
import { hasEndedTurn } from "./turns";

const MINUTE_MS = 60_000;

const isMeasured = (agent: AnyAgent) => agent.startedAt !== undefined;

// How long at least one of the agents was in a turn.
function workingTime(agents: AnyAgent[], now: number): number {
  const turns = agents.flatMap(({ turns = [] }) => turns).toSorted((one, other) => one.beganAt - other.beganAt);
  let working = 0;
  let countedUntil = 0;
  for (const { beganAt, endedAt = now } of turns) {
    working += Math.max(0, endedAt - Math.max(beganAt, countedUntil));
    countedUntil = Math.max(countedUntil, endedAt);
  }
  return working;
}

function costOf(agents: AnyAgent[]): Cost | undefined {
  // The others are in their first turn or never began one, and lack nothing so far.
  const due = agents.filter(hasEndedTurn);
  if (due.length === 0) return undefined;
  const known = due.flatMap(({ cost }) => (cost === undefined ? [] : [cost]));
  const isComplete = due.every(
    ({ cost, costFell, costLacks }) => cost !== undefined && !costFell && costLacks !== "ended turn",
  );
  if (known.length === 0) return { isComplete };
  return { dollars: known.reduce((sum, cost) => sum + cost, 0), isComplete };
}

// `counted` are all agents of the line, and `ending` those that its elapsed time ends with.
function statsOf(counted: AnyAgent[], ending: AnyAgent[], now: number): StatsView | undefined {
  const measured = counted.filter(isMeasured);
  const starts = measured.flatMap(({ startedAt }) => (startedAt === undefined ? [] : [startedAt]));
  if (starts.length === 0) return undefined;
  const end = Math.max(...ending.filter(isMeasured).map(({ endedAt = now }) => endedAt));
  const inMinutes = (time: number) => Math.floor(time / MINUTE_MS);
  const cost = costOf(measured);
  return {
    times: { working: inMinutes(workingTime(measured, now)), elapsed: inMinutes(end - Math.min(...starts)) },
    ...(cost && { cost }),
  };
}

function withUses(own: AnyAgent[], stats: StatsView | undefined): StatsWithUsesView | undefined {
  const uses = own.flatMap(({ uses: some }): Uses[] => (some ? [some] : []));
  if (uses.length === 0 && !stats) return undefined;
  return {
    ...stats,
    uses: uses.filter((one, index) => uses.findIndex((other) => isDeepStrictEqual(other, one)) === index),
  };
}

const statsOfLine = (agent: AnyAgent, below: StoredChild[], ending: AnyAgent[], now: number) =>
  withUses([agent], isMeasured(agent) ? statsOf([agent, ...below], ending, now) : undefined);

export const statsOfAgent = (agent: StoredAgent, now: number): StatsWithUsesView | undefined =>
  statsOfLine(agent, agent.children, [agent], now);

// `children` are all child agents under the same stage agent.
export function statsOfChild(child: StoredChild, children: StoredChild[], now: number): StatsWithUsesView | undefined {
  const allBelow = (parentId: string): StoredChild[] =>
    children.filter((one) => one.parentId === parentId).flatMap((one) => [one, ...allBelow(one.id)]);
  const below = allBelow(child.id);
  // One that Paseo doesn't have never ends.
  return statsOfLine(child, below, [child, ...below.filter(({ created }) => created)], now);
}

// Of a stage, a phase or the run, which are all told by their stage agents.
function statsAbove(agents: StoredAgent[], now: number): StatsView | undefined {
  // A child agent that Paseo doesn't have never ends, and the run outline doesn't show it.
  const present = agents.map((agent) => ({ ...agent, children: agent.children.filter(({ created }) => created) }));
  // Of a stage agent from before the update, only its new child agents can tell when the stage ended.
  const ending = present.flatMap((agent): AnyAgent[] => (isMeasured(agent) ? [agent] : agent.children));
  return statsOf(present.flatMap(withChildren), ending, now);
}

export const statsOfStage = (agents: StoredAgent[], now: number): StatsWithUsesView | undefined =>
  withUses(agents, statsAbove(agents, now));

export function statsOfRun({ agents }: StoredRun, now: number): Pick<RunView, "stats" | "phaseStats"> {
  const stats = statsAbove(agents, now);
  if (!stats) return {};
  const phaseStats: RunView["phaseStats"] = {};
  for (const phase of PHASE_NAMES) {
    const ofPhase = statsAbove(
      agents.filter(({ stage }) => stage in PHASES[phase]),
      now,
    );
    if (ofPhase) phaseStats[phase] = ofPhase;
  }
  return { stats, phaseStats };
}
