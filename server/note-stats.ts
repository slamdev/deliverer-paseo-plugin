import { isDeepStrictEqual } from "node:util";
import type { PaseoAgents } from "./paseo-agents";
import { findAnyAgent, type RunStore, withChildren } from "./run-store";

// Stores what Paseo tells of an agent for the stats of its run.
export function noteStats(runs: RunStore, agents: PaseoAgents): void {
  function note(agentId: string): void {
    const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
    const told = agents.get(agentId).uses;
    if (!agent || !told) return;
    // After a restart, Claude names a model that it chose itself only with its next answer.
    const { model = agent.uses?.model, ...rest } = told;
    const uses = { ...rest, ...(model && { model }) };
    if (isDeepStrictEqual(uses, agent.uses)) return;
    runs.changeAnyAgent(agentId, (current) => {
      current.uses = uses;
    });
  }
  // What it told before anyone listened.
  for (const { id } of runs.all().flatMap((run) => run.agents.flatMap(withChildren))) note(id);
  agents.subscribe(note);
}
