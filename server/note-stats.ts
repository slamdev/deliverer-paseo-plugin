import { isDeepStrictEqual } from "node:util";
import { hasBroughtTotal, type PaseoAgents, type Seen } from "./paseo-agents";
import { type AnyAgent, findAnyAgent, type RunStore, withChildren } from "./run-store";

// Notes a total, which covers all turns up to the one that brought it. The news of that can come after the hooks of its
// end and of later turns.
function coverTurns(agent: AnyAgent, { endedTurnId, isOfEnded, isNextRunning }: NonNullable<Seen["broughtBy"]>): void {
  const { costLacks, turns = [] } = agent;
  if (!costLacks) return;
  const lastEnded = turns.findIndex(({ id }) => id !== undefined && id === endedTurnId);
  const isOlder = turns.slice(lastEnded + (isOfEnded ? 1 : 2)).some(({ endedAt }) => endedAt !== undefined);
  // The later turn lacks its own.
  if (lastEnded >= 0 && isOlder) return;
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
  const { uses: told, cost, costFell, broughtBy } = seen;
  // After a restart, what Paseo has told since can be lower than what is stored.
  if (cost !== undefined && cost > (agent.cost ?? 0)) {
    runs.changeAnyAgent(agentId, (current) => {
      current.cost = cost;
      if (broughtBy) coverTurns(current, broughtBy);
    });
  } else if (
    agent.costLacks === "ended turn" &&
    // The next turn can already have been cut short and followed by another one.
    !agent.inTurn &&
    (agent.unheardTurn ?? agent.lastTurn)?.kind === "completed" &&
    hasBroughtTotal(seen, agent.endedTurnId, true)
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
