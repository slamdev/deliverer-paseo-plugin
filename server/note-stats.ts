import { isDeepStrictEqual } from "node:util";
import type { PaseoAgents, Seen } from "./paseo-agents";
import { type AnyAgent, findAnyAgent, type RunStore, withChildren } from "./run-store";

// Whether the turn with this id brought a total. Where it completed, one that is the same as before counts too: Paseo
// doesn't tell a turn that cost nothing from one that brought none, and the first is the likelier.
export const hasBroughtTotal = ({ costOf, totalAfter }: Seen, turnId: string | undefined, isCompleted: boolean) =>
  turnId !== undefined &&
  ((costOf?.isOfEnded && costOf.endedTurnId === turnId) || (isCompleted && totalAfter === turnId));

// Notes a total, which covers all turns up to the one that brought it. The news of that can come after the hooks of its
// end and of the next beginning.
function coverTurns(agent: AnyAgent, { endedTurnId, isOfEnded, isNextRunning }: NonNullable<Seen["costOf"]>): void {
  if (!agent.costLacks) return;
  const isEndNoted = endedTurnId === agent.endedTurnId;
  const isAfterIt = isOfEnded ? isNextRunning || isEndNoted : !isEndNoted;
  if (agent.inTurn && isAfterIt) agent.costLacks = "running turn";
  else delete agent.costLacks;
}

// Stores what Paseo tells of an agent for the stats of its run.
export function noteStatsOf(runs: RunStore, agents: PaseoAgents, agentId: string): void {
  const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
  if (!agent) return;
  const seen = agents.get(agentId);
  const { uses: told, cost, costFell, costOf } = seen;
  // After a restart, what Paseo has told since can be lower than what is stored.
  if (cost !== undefined && cost > (agent.cost ?? 0)) {
    runs.changeAnyAgent(agentId, (current) => {
      current.cost = cost;
      if (costOf) coverTurns(current, costOf);
    });
  } else if (
    agent.costLacks === "ended turn" &&
    // The next turn can already have been cut short and followed by another one.
    !agent.inTurn &&
    hasBroughtTotal(seen, agent.endedTurnId, true) &&
    agent.lastTurn?.kind === "completed"
  ) {
    runs.changeAnyAgent(agentId, (current) => {
      delete current.costLacks;
    });
  }
  if (costFell && !agent.costFell) {
    runs.changeAnyAgent(agentId, (current) => {
      current.costFell = true;
    });
  }
  if (!told) return;
  // After a restart, Claude names a model that it chose itself only with its next answer.
  const { model = agent.uses?.model, ...rest } = told;
  const uses = { ...rest, ...(model && { model }) };
  if (isDeepStrictEqual(uses, agent.uses)) return;
  runs.changeAnyAgent(agentId, (current) => {
    current.uses = uses;
  });
}

export function noteStats(runs: RunStore, agents: PaseoAgents): void {
  const note = (agentId: string) => noteStatsOf(runs, agents, agentId);
  // What it told before anyone listened.
  for (const { id } of runs.all().flatMap((run) => run.agents.flatMap(withChildren))) note(id);
  agents.subscribe(note);
}
