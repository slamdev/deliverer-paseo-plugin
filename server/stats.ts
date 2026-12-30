import { isDeepStrictEqual } from "node:util";
import type { StatsView, Times, Uses } from "../shared/run";
import { type StoredAgent, type StoredChild, withChildren } from "./run-store";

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

export function statsOfStage(agents: StoredAgent[], now: number): StatsView | undefined {
  // Of a stage agent from before the update, only its new child agents can tell when the stage ended.
  const ending = agents.flatMap((agent): AnyAgent[] => (isMeasured(agent) ? [agent] : agent.children));
  return toStats(agents, timesOf(agents.flatMap(withChildren), ending, now));
}
