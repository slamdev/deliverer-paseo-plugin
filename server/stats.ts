import { isDeepStrictEqual } from "node:util";
import type { RunView, StatsView, SumsView, Times, Uses } from "../shared/run";
import { PHASE_NAMES, PHASES } from "../shared/stages";
import { type StoredAgent, type StoredChild, type StoredRun, withChildren } from "./run-store";

type AnyAgent = StoredAgent | StoredChild;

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

// `counted` are all agents of the line, and `ending` those that its elapsed time ends with.
function timesOf(counted: AnyAgent[], ending: AnyAgent[], now: number): Times | undefined {
  const measured = counted.filter(isMeasured);
  const starts = measured.flatMap(({ startedAt }) => (startedAt === undefined ? [] : [startedAt]));
  if (starts.length === 0) return undefined;
  const end = Math.max(...ending.filter(isMeasured).map(({ endedAt = now }) => endedAt));
  const inMinutes = (time: number) => Math.floor(time / MINUTE_MS);
  return { working: inMinutes(workingTime(measured, now)), elapsed: inMinutes(end - Math.min(...starts)) };
}

function toStats(own: AnyAgent[], times: Times | undefined): StatsView | undefined {
  const uses = own.flatMap(({ uses: some }): Uses[] => (some ? [some] : []));
  if (uses.length === 0 && !times) return undefined;
  return {
    ...(times && { times }),
    uses: uses.filter((one, index) => uses.findIndex((other) => isDeepStrictEqual(other, one)) === index),
  };
}

const statsOfLine = (agent: AnyAgent, below: StoredChild[], now: number) =>
  toStats([agent], isMeasured(agent) ? timesOf([agent, ...below], [agent], now) : undefined);

export const statsOfAgent = (agent: StoredAgent, now: number): StatsView | undefined =>
  statsOfLine(agent, agent.children, now);

// `children` are all child agents under the same stage agent.
export function statsOfChild(child: StoredChild, children: StoredChild[], now: number): StatsView | undefined {
  const below = (parentId: string): StoredChild[] =>
    children.filter((one) => one.parentId === parentId).flatMap((one) => [one, ...below(one.id)]);
  return statsOfLine(child, below(child.id), now);
}

// Of a stage, a phase or the run, which are all told by their stage agents.
function timesAbove(agents: StoredAgent[], now: number): Times | undefined {
  // Of a stage agent from before the update, only its new child agents can tell when the stage ended.
  const ending = agents.flatMap((agent): AnyAgent[] => (isMeasured(agent) ? [agent] : agent.children));
  return timesOf(agents.flatMap(withChildren), ending, now);
}

export const statsOfStage = (agents: StoredAgent[], now: number): StatsView | undefined =>
  toStats(agents, timesAbove(agents, now));

// What the view tells of the whole run and of its phases.
export function sumsOfRun({ agents }: StoredRun, now: number): Pick<RunView, "stats" | "phaseStats"> {
  const sumsOf = (counted: StoredAgent[]): SumsView | undefined => {
    const times = timesAbove(counted, now);
    return times && { times };
  };
  const stats = sumsOf(agents);
  if (!stats) return {};
  const phaseStats: RunView["phaseStats"] = {};
  for (const phase of PHASE_NAMES) {
    const sums = sumsOf(agents.filter(({ stage }) => stage in PHASES[phase]));
    if (sums) phaseStats[phase] = sums;
  }
  return { stats, phaseStats };
}
