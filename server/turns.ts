import type { PluginServerContext } from "@getpaseo/plugin/server";
import { isOtherPlugin } from "./messages";
import { isStageAgent, type RunStore, type StoredAgent, type StoredChild } from "./run-store";

// Notes that a turn has begun. `answers` where it answers another plugin, or the human although the note was for an
// earlier turn.
export function beginTurn(agent: StoredAgent | StoredChild, answers?: "human" | "other plugin"): void {
  agent.inTurn = true;
  // The human's message still gets a turn of its own.
  if (answers === "other plugin" && agent.byHuman === "next turn") return;
  if (agent.byHuman === "next turn" || answers === "human") agent.byHuman = "last turn";
  else delete agent.byHuman;
  if (isStageAgent(agent) && agent.openAnswer) agent.openAnswer = "last turn";
}

// Notes when the turns of a run's agents begin and end. `onEnd` is called once the end is stored.
export function noteTurns(server: PluginServerContext, runs: RunStore, onEnd: (agentId: string) => void): void {
  const cancelledAt = new Map<string, number>();
  server.addHook("agent.turn.before", async ({ agent }, { account }) => {
    // A turn that Paseo starts with its own news can come first and take the mark. The human's message then replaces it
    // at once, while Paseo keeps its news back for two seconds after a turn was cancelled.
    const replaces = Date.now() - (cancelledAt.get(agent.id) ?? 0) < 1000;
    runs.changeAnyAgent(agent.id, (current) => {
      if (isOtherPlugin(account)) beginTurn(current, "other plugin");
      else beginTurn(current, replaces && current.byHuman !== undefined ? "human" : undefined);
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
