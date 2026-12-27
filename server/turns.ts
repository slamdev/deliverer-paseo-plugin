import type { PluginServerContext } from "@getpaseo/plugin/server";
import { isStageAgent, type RunStore, type StoredAgent, type StoredChild } from "./run-store";

// Notes that a turn has begun. `forHuman` where it answers the human although the note was for an earlier turn.
export function beginTurn(agent: StoredAgent | StoredChild, { forHuman = false } = {}): void {
  agent.inTurn = true;
  if (agent.byHuman === "next turn" || forHuman) agent.byHuman = "last turn";
  else delete agent.byHuman;
  if (isStageAgent(agent) && agent.openAnswer) agent.openAnswer = "last turn";
}

// Notes when the turns of a run's agents begin and end. `onEnd` is called once the end is stored.
export function noteTurns(server: PluginServerContext, runs: RunStore, onEnd: (agentId: string) => void): void {
  const cancelledAt = new Map<string, number>();
  server.addHook("agent.turn.before", async ({ agent }) => {
    // A turn that Paseo starts with its own news can come first and take the mark. The human's message then replaces it
    // at once, while Paseo keeps its news back for two seconds after a turn was cancelled.
    const replaces = Date.now() - (cancelledAt.get(agent.id) ?? 0) < 1000;
    runs.changeAnyAgent(agent.id, (current) => {
      beginTurn(current, { forHuman: replaces && current.byHuman !== undefined });
    });
  });
  server.addHook("agent.turn.after", async ({ agent, turnId, outcome }) => {
    if (outcome.kind === "canceled") cancelledAt.set(agent.id, Date.now());
    else cancelledAt.delete(agent.id);
    runs.changeAnyAgent(agent.id, (current) => {
      current.inTurn = false;
      if (turnId) current.endedTurnId = turnId;
      delete current.notStopped;
      current.lastTurn = {
        kind: outcome.kind,
        ...(outcome.kind === "failed" && { message: outcome.error.message, code: outcome.error.code }),
      };
    });
    onEnd(agent.id);
  });
}
