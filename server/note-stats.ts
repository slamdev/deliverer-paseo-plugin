import { isDeepStrictEqual } from "node:util";
import type { PaseoAgents } from "./paseo-agents";
import { findAnyAgent, type RunStore, withChildren } from "./run-store";

// Stores what Paseo tells of an agent for the stats of its run.
export function noteStatsOf(runs: RunStore, agents: PaseoAgents, agentId: string): void {
  const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
  if (!agent) return;
  const { uses: told, cost, costFell } = agents.get(agentId);
  // After a restart, what Paseo has told since can be lower than what is stored.
  if (cost !== undefined && cost > (agent.cost ?? 0)) {
    runs.changeAnyAgent(agentId, (current) => {
      current.cost = cost;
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
