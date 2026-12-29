import { type Answer, answerText, isAnswered, type Question } from "../../shared/questions";
import type { StoredAgent, StoredRun } from "../run-store";

// The agents whose place it took, the first one first.
function replacedBy(run: StoredRun, agent: StoredAgent): StoredAgent[] {
  const last = run.agents.find(({ id }) => id === agent.replaces);
  return last ? [...replacedBy(run, last), last] : [];
}

// What clearing the workspaces of the child agents of those has left: the branches with work that is not in the run's
// branch, and the folders that could not be cleared.
function leftBy({ childWorkspaces = [] }: StoredRun, replaced: StoredAgent[]) {
  const used = new Set(replaced.flatMap(({ children }) => children.map(({ workspaceId }) => workspaceId)));
  const left = childWorkspaces.filter(({ id }) => used.has(id));
  return {
    unmergedBranches: [...new Set(left.flatMap(({ unmerged = [] }) => unmerged))].join(", "),
    keptFolders: left.flatMap(({ kept, directory }) => (kept === undefined ? [] : [directory])).join(", "),
  };
}

// Every answer that the human has sent to this agent or that it was handed, in order.
export function answersKnownTo(run: StoredRun, agent: StoredAgent): { question: Question; answer: Answer }[] {
  const before = agent.withAnswers && run.agents.find(({ id }) => id === agent.replaces);
  const own = agent.rounds.flatMap(({ questions, answers, sent }) =>
    questions.flatMap((question, index) => {
      const answer = answers[index];
      return sent && answer && isAnswered(answer) ? [{ question, answer }] : [];
    }),
  );
  return [...(before ? answersKnownTo(run, before) : []), ...own];
}

// What an agent that took the place of another one has to know, for the block with how every handoff suffix begins.
export function retryValues(run: StoredRun, agent: StoredAgent) {
  const replaced = replacedBy(run, agent);
  // It has no rounds of its own yet.
  const answers = replaced.length > 0 ? answersKnownTo(run, agent) : [];
  return {
    isReplacement: replaced.length > 0,
    ...leftBy(run, replaced),
    hasAnswers: answers.length > 0,
    answers: answers.map(({ question: { title, body, options = [] }, answer }) => ({
      question: title,
      body,
      answer: answerText(answer),
      details: options.filter(({ label, detail }) => detail && answer.picks.includes(label)),
    })),
  };
}
