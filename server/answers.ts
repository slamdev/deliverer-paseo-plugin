import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  type Answer,
  answerText,
  changeAnswerRpc,
  isAnswered,
  isSameAnswer,
  type Question,
  saveAnswersRpc,
  sendAnswersRpc,
} from "../shared/questions";
import { reasonOf } from "../shared/reason-of";
import { reportsLast } from "../shared/stages";
import { agentText } from "./agent-texts";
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

const questionAndAnswer = ({ title }: Question, answer: Answer) => ({ question: title, answer: answerText(answer) });

function answersMessage(number: number, { questions, answers }: StoredRound): string {
  const answered: ReturnType<typeof questionAndAnswer>[] = [];
  const missing: string[] = [];
  for (const [index, question] of questions.entries()) {
    const answer = answers[index];
    if (answer && isAnswered(answer)) answered.push(questionAndAnswer(question, answer));
    else missing.push(`"${question.title}"`);
  }
  return agentText("messages/answers", {
    round: number,
    answeredCount: answered.length,
    all: questions.length,
    answered,
    missing: missing.join(", "),
  });
}

// What a message with an answer changes about its agent.
function note(agent: StoredAgent | StoredChild): void {
  if (!isStageAgent(agent)) return;
  agent.reminded = false;
  openAnswer(agent);
}

export function handleAnswers(server: PluginServerContext, runs: RunStore, messages: Messages): void {
  server.handle(saveAnswersRpc, ({ agentId, roundId, answers, madeOn }) => {
    let saved = false;
    const overtakenBy = answers.map((): Answer | null => null);
    runs.changeAgent(agentId, (agent) => {
      const round = openRound(agent);
      if (round?.id !== roundId) return;
      saved = true;
      round.answers = round.answers.map((old, index) => {
        const answer = answers[index];
        if (!answer || isSameAnswer(answer, old)) return old;
        const seen = madeOn?.[index];
        if (!seen || isSameAnswer(seen, old)) return answer;
        overtakenBy[index] = old;
        return old;
      });
    });
    if (!saved) return GONE;
    return { refused: null, ...(overtakenBy.some(Boolean) && { overtakenBy }) };
  });

  server.handle(sendAnswersRpc, async ({ agentId, roundId }, { paseo }) => {
    const run = runs.findByAgent(agentId);
    if (run?.stopped) return whileStopped("The answers can be sent");
    const agent = findAgent(run, agentId);
    const round = agent && openRound(agent);
    if (!round || round.id !== roundId) return GONE;
    try {
      // Nothing waits in between, so that of two devices that send at once only one does.
      const text = answersMessage(agent.rounds.length, round);
      await messages.send(agentId, text, { paseo, kind: "answers", sentRound: roundId, note });
      return { refused: null };
    } catch (error) {
      return { refused: `The answers did not reach the agent: ${reasonOf(error)}` };
    }
  });

  server.handle(changeAnswerRpc, async ({ agentId, roundId, question: at, answer }, { paseo }) => {
    const run = runs.findByAgent(agentId);
    if (run?.stopped) return whileStopped("The answer can be changed");
    const agent = findAgent(run, agentId);
    const { rounds = [], dismissed } = agent ?? {};
    if (dismissed) return NOT_SENT;
    const index = rounds.findIndex(({ id, sent }) => id === roundId && sent);
    const question = rounds[index]?.questions[at];
    const earlier = rounds[index]?.answers[at];
    if (!question || !earlier || !isAnswered(earlier)) return NOT_SENT;
    const message = agentText("messages/changed-answer", {
      round: index + 1,
      ...questionAndAnswer(question, answer),
      hasHandedOn: agent?.report !== undefined && !reportsLast(agent),
    });
    const changed = { roundId, question: at, from: earlier, to: answer };
    try {
      await messages.send(agentId, message, { paseo, kind: "answers", changed, note });
      return { refused: null };
    } catch (error) {
      return { refused: `The change did not reach the agent: ${reasonOf(error)}` };
    }
  });
}
