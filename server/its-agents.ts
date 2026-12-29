import { agentText } from "./agent-texts";
import type { Messages } from "./messages";
import type { PaseoAgents } from "./paseo-agents";
import {
  findAnyAgent,
  findStageAgent,
  isHalted,
  isStageAgent,
  type OfItsAgents,
  openRound,
  type RunStore,
} from "./run-store";

export const NOTHING: OfItsAgents = {
  wasStopped: false,
  workspacesGone: false,
  branches: [],
  agentsContinue: [],
  unstarted: [],
  unreached: [],
};

export const isNews = ({ workspacesGone, agentsContinue, unstarted, unreached }: OfItsAgents) =>
  workspacesGone || agentsContinue.length > 0 || unstarted.length > 0 || unreached.length > 0;

/** Adds what a message told that never arrived. */
export function addNews(earlier: OfItsAgents | undefined, news: OfItsAgents): OfItsAgents {
  if (!earlier) return news;
  const all = <Value>(one: Value[], other: Value[]) => [...new Set([...one, ...other])];
  const { agentsContinue } = news;
  const isRepeated = (childId: string) => agentsContinue.some((other) => other.childId === childId);
  return {
    wasStopped: earlier.wasStopped || news.wasStopped,
    workspacesGone: earlier.workspacesGone || news.workspacesGone,
    branches: all(earlier.branches, news.branches),
    agentsContinue: [...earlier.agentsContinue.filter(({ childId }) => !isRepeated(childId)), ...agentsContinue],
    unstarted: all(earlier.unstarted, news.unstarted),
    unreached: all(earlier.unreached, news.unreached),
  };
}

/** What the texts about an agent's own agents need. */
export const valuesOfItsAgents = ({
  wasStopped,
  workspacesGone,
  branches,
  agentsContinue,
  unstarted,
  unreached,
}: OfItsAgents) => ({
  wasStopped,
  workspacesGone,
  branches: branches.join(", "),
  someContinue: agentsContinue.length > 0,
  agentsContinue: agentsContinue.map(({ child, childId }) => ({ child, childId })),
  unstarted: unstarted.join(", "),
  unreached: unreached.join(", "),
});

/**
 * Tells an agent what became of its own agents, in a message of its own. Never rejects: what doesn't arrive is kept for
 * the next Continue.
 */
export async function tellOfItsAgents(
  runs: RunStore,
  agents: PaseoAgents,
  messages: Messages,
  agentId: string,
  news: OfItsAgents,
): Promise<void> {
  const run = runs.findByAgent(agentId);
  const agent = findAnyAgent(run, agentId);
  const stageAgent = findStageAgent(run, agentId);
  if (!run || !agent || !stageAgent || !isNews(news)) return;
  // Nobody needs them any more.
  if (stageAgent.dismissed || stageAgent.report) return;
  if (isHalted(run, stageAgent) || agents.get(agentId).isGone) {
    runs.changeAnyAgent(agentId, (current) => {
      current.ofItsAgents = addNews(current.ofItsAgents, news);
    });
    return;
  }
  const text = agentText("messages/its-agents", {
    hasQuestions: isStageAgent(agent) && openRound(agent) !== undefined,
    ...valuesOfItsAgents(news),
  });
  await messages
    .send(agentId, text, { ofItsAgents: news })
    .catch((error: unknown) => console.error(`Agent ${agentId} did not hear of its agents:`, error));
}
