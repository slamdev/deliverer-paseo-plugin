import type { PluginServerContext } from "@getpaseo/plugin/server";
import { answerText, isAnswered, saveAnswersRpc, sendAnswersRpc } from "../shared/questions";
import { openRound, type RunStore, type StoredRound } from "./run-store";

const GONE = { refused: "These questions are no longer open." };

function answersMessage(number: number, { questions, answers }: StoredRound): string {
  const parts = [`Answers to round ${number} (${answers.filter(isAnswered).length} of ${questions.length})`];
  const missing: string[] = [];
  for (const [index, { title }] of questions.entries()) {
    const answer = answers[index];
    if (answer && isAnswered(answer)) parts.push(`**${title}**\n${answerText(answer)}`);
    else missing.push(`"${title}"`);
  }
  if (missing.length > 0) {
    parts.push(`Not answered yet: ${missing.join(", ")}. Do not assume an answer. Ask again in your next round.`);
  }
  return parts.join("\n\n");
}

export function handleAnswers(server: PluginServerContext, runs: RunStore): void {
  // Checked and changed in one step, so that of two devices that send at once only one does. Returns whether the round
  // was open.
  function changeOpenRound(agentId: string, roundId: string, edit: (round: StoredRound, number: number) => void) {
    let found = false;
    runs.changeAgent(agentId, (agent) => {
      const round = openRound(agent);
      if (round?.id !== roundId) return;
      found = true;
      edit(round, agent.rounds.length);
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
    let message = "";
    const sent = changeOpenRound(agentId, roundId, (round, number) => {
      round.sent = true;
      message = answersMessage(number, round);
    });
    if (!sent) return GONE;
    try {
      // Paseo stops a turn that still runs otherwise.
      await paseo.agents.ref(agentId).send(message, { activeTurnBehavior: "queue" });
      return { refused: null };
    } catch (error) {
      runs.changeAgent(agentId, ({ rounds }) => {
        const round = rounds.find(({ id }) => id === roundId);
        if (round) round.sent = false;
      });
      const reason = error instanceof Error ? error.message : String(error);
      return { refused: `The answers did not reach the agent: ${reason}` };
    }
  });
}
