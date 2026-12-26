import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  type Answer,
  answerText,
  changeAnswerRpc,
  changedHeading,
  isAnswered,
  type Question,
  saveAnswersRpc,
  sendAnswersRpc,
  sentHeading,
} from "../shared/questions";
import { sendMessage } from "./messages";
import { findAgent, openRound, type RunStore, type StoredAgent, type StoredRound } from "./run-store";

const GONE = { refused: "These questions are no longer open." };

const NOT_SENT = { refused: "This answer can no longer be changed." };

const whileStopped = (what: string) => ({ refused: `This run is stopped. ${what} once it is continued.` });

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const answered = ({ title }: Question, answer: Answer) => `**${title}**\n${answerText(answer)}`;

function answersMessage(number: number, { questions, answers }: StoredRound): string {
  const parts = [sentHeading(number, answers.filter(isAnswered).length, questions.length)];
  const missing: string[] = [];
  for (const [index, question] of questions.entries()) {
    const answer = answers[index];
    if (answer && isAnswered(answer)) parts.push(answered(question, answer));
    else missing.push(`"${question.title}"`);
  }
  if (missing.length > 0) {
    parts.push(`Not answered yet: ${missing.join(", ")}. Do not assume an answer. Ask again in your next round.`);
  }
  return parts.join("\n\n");
}

export function handleAnswers(server: PluginServerContext, runs: RunStore): void {
  // Checked and changed in one step, so that of two devices that send at once only one does. Returns whether the round
  // was open.
  function changeOpenRound(
    agentId: string,
    roundId: string,
    edit: (round: StoredRound, number: number, agent: StoredAgent) => void,
  ) {
    let found = false;
    runs.changeAgent(agentId, (agent) => {
      const round = openRound(agent);
      if (round?.id !== roundId) return;
      found = true;
      edit(round, agent.rounds.length, agent);
    });
    return found;
  }

  server.handle(saveAnswersRpc, ({ agentId, roundId, answers }) => {
    const saved = changeOpenRound(agentId, roundId, (round) => {
      round.answers = round.answers.map((old, index) => answers[index] ?? old);
    });
    return saved ? { refused: null } : GONE;
  });

  server.handle(sendAnswersRpc, async ({ agentId, roundId }, { paseo }) => {
    if (runs.findByAgent(agentId)?.stopped) return whileStopped("The answers can be sent");
    let message = "";
    const sent = changeOpenRound(agentId, roundId, (round, number, agent) => {
      round.sent = true;
      agent.reminded = false;
      message = answersMessage(number, round);
    });
    if (!sent) return GONE;
    try {
      await sendMessage(paseo, runs, agentId, message);
      return { refused: null };
    } catch (error) {
      runs.changeAgent(agentId, ({ rounds }) => {
        const round = rounds.find(({ id }) => id === roundId);
        if (round) round.sent = false;
      });
      return { refused: `The answers did not reach the agent: ${reasonOf(error)}` };
    }
  });

  server.handle(changeAnswerRpc, async ({ agentId, roundId, question: at, answer }, { paseo }) => {
    const run = runs.findByAgent(agentId);
    if (run?.stopped) return whileStopped("The answer can be changed");
    const { rounds = [] } = findAgent(run, agentId) ?? {};
    const index = rounds.findIndex(({ id, sent }) => id === roundId && sent);
    const question = rounds[index]?.questions[at];
    const earlier = rounds[index]?.answers[at];
    if (!question || !earlier || !isAnswered(earlier)) return NOT_SENT;
    const message = [
      changedHeading(index + 1),
      answered(question, answer),
      "This replaces the earlier answer. Rework what followed from it, and ask again where that opens a decision.",
    ].join("\n\n");
    try {
      await sendMessage(paseo, runs, agentId, message);
    } catch (error) {
      return { refused: `The change did not reach the agent: ${reasonOf(error)}` };
    }
    // Only now, so that the run never holds an answer that the agent was not told.
    runs.changeAgent(agentId, (agent) => {
      const round = agent.rounds.find(({ id }) => id === roundId);
      if (round) round.answers[at] = answer;
      agent.reminded = false;
    });
    return { refused: null };
  });
}
