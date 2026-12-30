import { isDeepStrictEqual } from "node:util";
import type { StatsView } from "../shared/run";
import type { StoredAgent, StoredChild } from "./run-store";

const statsOf = (agents: (StoredAgent | StoredChild)[]): StatsView | undefined => {
  const uses = agents.flatMap((agent) => agent.uses ?? []);
  if (uses.length === 0) return undefined;
  return { uses: uses.filter((one, index) => uses.findIndex((other) => isDeepStrictEqual(other, one)) === index) };
};

export const statsOfAgent = (agent: StoredAgent | StoredChild): StatsView | undefined => statsOf([agent]);

export const statsOfStage = (agents: StoredAgent[]): StatsView | undefined => statsOf(agents);
