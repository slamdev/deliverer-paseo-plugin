import { type Answer, answerText, isAnswered, type Question } from "../../shared/questions";
import type { StoredAgent, StoredRun } from "../run-store";

// The agents whose place it took, the first one first.
function replacedBy(run: StoredRun, agent: StoredAgent): StoredAgent[] {
  const last = run.agents.find(({ id }) => id === agent.replaces);
  return last ? [...replacedBy(run, last), last] : [];
}

// The branches with work of the child agents of those that is not in the run's branch.
function branchesLeft({ childWorkspaces = [] }: StoredRun, replaced: StoredAgent[]): string[] {
  const used = new Set(replaced.flatMap(({ children }) => children.map(({ workspaceId }) => workspaceId)));
  return [...new Set(childWorkspaces.filter(({ id }) => used.has(id)).flatMap(({ unmerged = [] }) => unmerged))];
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

// What an agent that took the place of another one has to know. Empty for any other. Its wording is settled, like that of
// the handoff suffixes.
export function retryText(run: StoredRun, agent: StoredAgent): string {
  const replaced = replacedBy(run, agent);
  if (replaced.length === 0) return "";
  const parts = [
    "An earlier agent of this run was replaced on this work. What it published, committed, left uncommitted or claimed may still be there and is now yours: look for it first and carry on from it, so that nothing exists twice. A ticket that it claimed counts as unclaimed for you.",
  ];
  const branches = branchesLeft(run, replaced);
  if (branches.length > 0) parts.push(`These branches of its subagents were not merged: ${branches.join(", ")}`);
  // It has no rounds of its own yet.
  const answers = answersKnownTo(run, agent);
  if (answers.length > 0) {
    parts.push(
      "The user already answered these questions. Do not ask them again:",
      // With their bodies, because it saw none of them.
      ...answers.map(
        ({ question: { title, body }, answer }) => `**${title}**\n${body}\n\nAnswer: ${answerText(answer)}`,
      ),
    );
  }
  return parts.map((part) => `\n\n${part}`).join("");
}
