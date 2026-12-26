import type { PluginServerContext } from "@getpaseo/plugin/server";
import { sendMessage } from "./messages";
import type { PaseoAgents } from "./paseo-agents";
import { findAgent, type RunStore } from "./run-store";
import { needsReminder } from "./states";

const REMINDER =
  "Your turn ended without a question and without a report. If you need the user, ask with `deliverer_ask`. If this stage is finished, call `deliverer_report`. Otherwise carry on, or end your turn again if you are only waiting for a command that still runs.";

export function remindAgents(server: PluginServerContext, runs: RunStore, agents: PaseoAgents): void {
  async function remind(agentId: string): Promise<void> {
    // What Paseo last told can be older than the end of the turn.
    const seen = await agents.look(agentId);
    let reminds = false;
    runs.changeAgent(agentId, (agent, run) => {
      if (run.stopped || !needsReminder(agent, seen)) return;
      agent.reminded = true;
      reminds = true;
    });
    if (reminds) await sendMessage(server.paseo, runs, agentId, REMINDER);
  }

  const check = (agentId: string) => {
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    if (!agent || run?.stopped || !needsReminder(agent, agents.get(agentId))) return;
    // If it doesn't arrive, the agent waits for the human as after any other reminder.
    remind(agentId).catch((error: unknown) => console.error(`Could not remind agent ${agentId}:`, error));
  };
  // Paseo tells of a turn's end twice, in no fixed order: through a hook, which changes the run, and as news of the agent.
  runs.subscribe((workspaceId) => runs.get(workspaceId)?.agents.forEach(({ id }) => check(id)));
  agents.subscribe(check);
}
