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
import { reasonOf } from "../shared/reason-of";
import type { Messages } from "./messages";
import { openAnswer } from "./open-answers";
import {
  findAgent,
  isStageAgent,
  openRound,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  type StoredRound,
} from "./run-store";

const GONE = { refused: "These questions are no longer open." };

const NOT_SENT = { refused: "This answer can no longer be changed." };

const whileStopped = (what: string) => ({ refused: `This run is stopped. ${what} once it is continued.` });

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

// Changes one round of an agent as part of a message about it.
const inRound = (roundId: string, edit: (round: StoredRound) => void) => (agent: StoredAgent | StoredChild) => {
  if (!isStageAgent(agent)) return;
  const round = agent.rounds.find(({ id }) => id === roundId);
  if (round) edit(round);
  agent.reminded = false;
  openAnswer(agent, "next turn");
};

export function handleAnswers(server: PluginServerContext, runs: RunStore, messages: Messages): void {
  server.handle(saveAnswersRpc, ({ agentId, roundId, answers }) => {
    let saved = false;
    runs.changeAgent(agentId, (agent) => {
      const round = openRound(agent);
      if (round?.id !== roundId) return;
      saved = true;
      round.answers = round.answers.map((old, index) => answers[index] ?? old);
    });
    return saved ? { refused: null } : GONE;
  });

  server.handle(sendAnswersRpc, async ({ agentId, roundId }, { paseo }) => {
    const run = runs.findByAgent(agentId);
    if (run?.stopped) return whileStopped("The answers can be sent");
    const agent = findAgent(run, agentId);
    const round = agent && openRound(agent);
    if (!round || round.id !== roundId) return GONE;
    const note = inRound(roundId, (open) => {
      open.sent = true;
    });
    try {
      // Nothing waits in between, so that of two devices that send at once only one does.
      await messages.send(agentId, answersMessage(agent.rounds.length, round), { paseo, roundId, note });
      return { refused: null };
    } catch (error) {
      return { refused: `The answers did not reach the agent: ${reasonOf(error)}` };
    }
  });

  server.handle(changeAnswerRpc, async ({ agentId, roundId, question: at, answer }, { paseo }) => {
    const run = runs.findByAgent(agentId);
    if (run?.stopped) return whileStopped("The answer can be changed");
    const { rounds = [], dismissed } = findAgent(run, agentId) ?? {};
    if (dismissed) return NOT_SENT;
    const index = rounds.findIndex(({ id, sent }) => id === roundId && sent);
    const question = rounds[index]?.questions[at];
    const earlier = rounds[index]?.answers[at];
    if (!question || !earlier || !isAnswered(earlier)) return NOT_SENT;
    const message = [
      changedHeading(index + 1),
      answered(question, answer),
      "This replaces the earlier answer. Rework what followed from it, and ask again where that opens a decision.",
    ].join("\n\n");
    const note = inRound(roundId, ({ answers }) => {
      answers[at] = answer;
    });
    try {
      await messages.send(agentId, message, { paseo, roundId, note });
      return { refused: null };
    } catch (error) {
      return { refused: `The change did not reach the agent: ${reasonOf(error)}` };
    }
  });
}
