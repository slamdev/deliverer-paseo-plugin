import type { PluginServerContext } from "@getpaseo/plugin/server";
import { isOtherPlugin } from "./messages";
import type { PaseoAgents, Seen } from "./paseo-agents";
import { findAnyAgent, isStageAgent, type RunStore, type StoredAgent, type StoredChild } from "./run-store";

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

// Paseo tells nobody of a turn that ends with its workspace or with Paseo itself.
export function endTurnUnheard(agent: StoredAgent | StoredChild, { endedTurnId }: Seen): void {
  agent.inTurn = false;
  agent.endedTurnId = endedTurnId;
  agent.lastTurn = { kind: "canceled" };
  delete agent.notStopped;
}

// How Paseo's ids of the turns begin that Claude starts by itself.
const BY_ITSELF = "autonomous-";

// Paseo closes all agents before it stops the plugin, and takes at most half a minute for both.
const PASEO_STOPS_WITHIN_MS = 30_000;

export interface Turns {
  // To be called when a message of the human goes into a turn that runs. If Claude is already writing its last text, it
  // begins one more turn for that by itself.
  expectOneMore(agentId: string): void;
}

// Notes when the turns of a run's agents begin and end. `onEnd` is called once the end is stored.
export function noteTurns(
  server: PluginServerContext,
  runs: RunStore,
  agents: PaseoAgents,
  onEnd: (agentId: string) => void,
): Turns {
  const cancelledAt = new Map<string, number>();
  // When the turn ended that a message of the human went into. `null` while it runs.
  const heardAt = new Map<string, number | null>();
  const isRecent = (time: number | null | undefined) => Date.now() - (time ?? 0) < 1000;

  server.addHook("agent.turn.before", async ({ agent, turnId }, { account }) => {
    // A turn that Paseo starts with its own news can come first and take the mark. The human's message then replaces it
    // at once, while Paseo keeps its news back for two seconds after a turn was cancelled.
    const replaces = isRecent(cancelledAt.get(agent.id));
    const goesOn = turnId?.startsWith(BY_ITSELF) && isRecent(heardAt.get(agent.id));
    heardAt.delete(agent.id);
    runs.changeAnyAgent(agent.id, (current) => {
      if (isOtherPlugin(account)) beginTurn(current, "other plugin");
      else beginTurn(current, goesOn || (replaces && current.byHuman !== undefined) ? "human" : undefined);
    });
  });
  server.addHook("agent.turn.after", async ({ agent, turnId, outcome }) => {
    if (outcome.kind === "canceled") cancelledAt.set(agent.id, Date.now());
    else cancelledAt.delete(agent.id);
    if (heardAt.has(agent.id)) heardAt.set(agent.id, Date.now());
    runs.changeAnyAgent(agent.id, (current) => {
      current.inTurn = false;
      if (turnId) current.endedTurnId = turnId;
      delete current.notStopped;
      current.lastTurn = {
        kind: outcome.kind,
        ...(outcome.kind === "failed" && { message: outcome.error.message, code: outcome.error.code }),
        ...(outcome.kind === "completed" && turnId?.startsWith(BY_ITSELF) && { byItself: true }),
      };
    });
    onEnd(agent.id);
  });

  // An agent that is closed in the middle of a turn gets no other event. When Paseo itself stops, that turn is only cut
  // off, and the plugin is gone before the time is up.
  async function endClosed(agentId: string, turnId: string | undefined): Promise<void> {
    const seen = await agents.look(agentId);
    const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
    if (!agent?.inTurn || seen.inTurn || agent.endedTurnId !== turnId) return;
    runs.changeAnyAgent(agentId, (current) => endTurnUnheard(current, seen));
    onEnd(agentId);
  }
  server.addHook("agent.close.after", async ({ agent: { id } }) => {
    const agent = findAnyAgent(runs.findByAgent(id), id);
    if (!agent?.inTurn) return;
    setTimeout(() => {
      endClosed(id, agent.endedTurnId).catch((error: unknown) =>
        console.error(`Could not end the turn of agent ${id}:`, error),
      );
    }, PASEO_STOPS_WITHIN_MS).unref();
  });

  return { expectOneMore: (agentId) => void heardAt.set(agentId, null) };
}
