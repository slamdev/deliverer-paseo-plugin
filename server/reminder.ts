import type { Start } from "./catch-up";
import type { Messages } from "./messages";
import type { PaseoAgents } from "./paseo-agents";
import { findAgent, isStageAgent, type RunStore, type StoredAgent, type StoredChild } from "./run-store";
import { needsReminder, seenWithChildren } from "./states";

const REMINDER =
  "Your turn ended without a question and without a report. If you need the user, ask with `deliverer_ask`. If this stage is finished, call `deliverer_report`. Otherwise carry on, or end your turn again if you are only waiting for a command that still runs.";

export function remindAgents(runs: RunStore, agents: PaseoAgents, messages: Messages, start: Start): void {
  const needs = (agent: StoredAgent) => needsReminder(agent, seenWithChildren(agents, agent.id, agent.children));

  async function remind(agentId: string): Promise<void> {
    // After a restart, Paseo needs a moment to know again what it waits for.
    if (agents.get(agentId).isClosed) await start.caughtUp;
    // What Paseo last told can be older than the end of the turn.
    await agents.look(agentId);
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    if (!agent || run?.stopped || !needs(agent)) return;
    const note = (reminded: StoredAgent | StoredChild) => {
      if (isStageAgent(reminded)) reminded.reminded = true;
    };
    await messages.send(agentId, REMINDER, { note });
  }

  const check = (agentId: string) => {
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    if (!agent || run?.stopped || !needs(agent)) return;
    // If it doesn't arrive, the agent waits for the human as after any other reminder.
    remind(agentId).catch((error: unknown) => console.error(`Could not remind agent ${agentId}:`, error));
  };
  // Paseo tells of a turn's end twice, in no fixed order: through a hook, which changes the run, and as news of the agent.
  runs.subscribe((workspaceId) => runs.get(workspaceId)?.agents.forEach(({ id }) => check(id)));
  agents.subscribe(check);
  // Also one that stopped without the plugin.
  void start.caughtUp.then(() => runs.all().forEach((run) => run.agents.forEach(({ id }) => check(id))));
}
