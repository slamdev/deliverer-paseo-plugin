import type { Start } from "./catch-up";
import type { PaseoAgents } from "./paseo-agents";
import { findStageAgent, isStageAgent, type RunStore, type StoredAgent, type StoredChild } from "./run-store";
import { isAtWork } from "./states";

// Notes that something of the human goes to a stage agent. While that isn't answered, Continue lets it go on also after its
// report, when its stage no longer needs it.
export function openAnswer(agent: StoredAgent | StoredChild, turn: StoredAgent["openAnswer"]): void {
  if (!isStageAgent(agent)) return;
  // Whatever a stop cut off before was not for the human.
  if (agent.report && !agent.openAnswer) delete agent.stoppedAtWork;
  // One that still waits for its turn outlasts the turn that runs.
  agent.openAnswer = agent.openAnswer === "next turn" ? "next turn" : turn;
}

// Whether nothing is left that belongs, or could belong, to the answer.
function isAnswered(agent: StoredAgent, agents: PaseoAgents): boolean {
  return (
    agent.openAnswer === "last turn" &&
    !agent.stoppedAtWork &&
    !agent.sending &&
    !isAtWork(agent, [], agents) &&
    agent.children.every((child) => agents.get(child.id).isGone || !isAtWork(child, [], agents))
  );
}

export function closeAnswers(runs: RunStore, agents: PaseoAgents, start: Start): void {
  async function close(agentId: string): Promise<void> {
    // After a restart, Paseo needs a moment to know again what it waits for.
    if (agents.get(agentId).isClosed) await start.caughtUp;
    // Paseo tells a moment later that another turn follows.
    await agents.look(agentId);
    const agent = findStageAgent(runs.findByAgent(agentId), agentId);
    if (!agent || !isAnswered(agent, agents)) return;
    runs.changeAgent(agentId, (current) => {
      delete current.openAnswer;
    });
  }

  function check(agent: StoredAgent | undefined): void {
    if (!agent || !isAnswered(agent, agents)) return;
    close(agent.id).catch((error: unknown) => console.error(`Could not look at agent ${agent.id}:`, error));
  }
  runs.subscribe((workspaceId) => runs.get(workspaceId)?.agents.forEach(check));
  agents.subscribe((agentId) => check(findStageAgent(runs.findByAgent(agentId), agentId)));
  void start.caughtUp.then(() => runs.all().forEach((run) => run.agents.forEach(check)));
}
