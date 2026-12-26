import type { StoredAgent, StoredChild } from "./run-store";

// Notes that a turn has begun. `forHuman` when it answers a message of theirs whatever was noted before.
export function beginTurn(agent: StoredAgent | StoredChild, { forHuman = false } = {}): void {
  agent.inTurn = true;
  if (agent.byHuman === "next turn" || forHuman) agent.byHuman = "last turn";
  else delete agent.byHuman;
}
