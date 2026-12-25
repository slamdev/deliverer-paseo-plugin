// PROTOTYPE, throwaway: how an agent's questions reach the human.
import { randomUUID } from "node:crypto";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  ANSWERS_START,
  answerText,
  ASK_KEY,
  boardSchema,
  changeRpc,
  draftRpc,
  isAnswered,
  questionSchema,
  sendRpc,
  type Answer,
  type Board,
  type Question,
  type Round,
} from "../shared/prototype-ask";

const log = (event: string, data: unknown) => console.log(`[ask] ${event}`, JSON.stringify(data));

const readBoard = (metadata: Readonly<Record<string, unknown>> | null | undefined): Board =>
  boardSchema.safeParse(metadata?.[ASK_KEY]).data ?? { open: null, past: [] };

const line = (question: Question, answer: Answer, i: number) =>
  `**Q${i + 1} - ${question.title}**\n${answerText(answer)}`;

function message(round: Round, answers: Answer[]): string {
  const all = round.questions.map((question, i) => ({ question, answer: answers[i]!, i }));
  const given = all.filter(({ answer }) => isAnswered(answer));
  const open = all.filter(({ answer }) => !isAnswered(answer)).map(({ i }) => `Q${i + 1}`);
  const parts = [
    `${ANSWERS_START} ${round.number} (${given.length} of ${all.length})`,
    ...given.map(({ question, answer, i }) => line(question, answer, i)),
  ];
  if (open.length > 0) {
    parts.push(`Not answered yet: ${open.join(", ")}. Do not assume an answer. Ask again in your next round.`);
  }
  return parts.join("\n\n");
}

export function contributePrototypeAsk(server: PluginServerContext) {
  const askTool = defineAgentTool({
    name: "deliverer_ask",
    description:
      "Ask the human. This is the only way your questions reach them: they do not see questions you write in the chat, " +
      "and your built-in question tool is not available. Pass a whole round at once. The call returns immediately. " +
      "Then end your turn; the answers arrive as your next message, perhaps hours later. " +
      "A new call replaces the questions still open; an empty list closes them.",
    input: z.object({ questions: z.array(questionSchema) }),
    async execute({ questions }, { agent, paseo, notifications }) {
      const ref = paseo.agents.ref(agent.id);
      await ref.refresh();
      const { past } = readBoard(ref.metadata);
      log("asked", { agent: agent.id, title: agent.title, parent: agent.parentAgentId, questions });
      if (questions.length === 0) {
        await ref.setMetadata({ [ASK_KEY]: { open: null, past } });
        return { text: "No questions are open now." };
      }
      const open: Round = {
        id: randomUUID(),
        number: past.length + 1,
        questions,
        answers: questions.map(() => ({ picks: [], text: "" })),
      };
      await ref.setMetadata({ [ASK_KEY]: { open, past } });
      const sent = await notifications.send({
        title: `${agent.title ?? "An agent"}: ${questions.length} ${questions.length === 1 ? "question" : "questions"}`,
        body: questions.map(({ title }) => title).join(" · "),
        key: `ask:${open.id}`,
        open: { type: "agent", agentId: agent.id },
      });
      log("notification", sent);
      return {
        text:
          "The human sees the questions now. End your turn with one short sentence, without repeating them. " +
          "If they write a message instead of answering, reply to it; the questions stay open. " +
          "If that message settles some of them, call this tool again with only those still open, or with an empty list.",
      };
    },
  });

  server.addHook("agent.open.before", async ({ request }) => {
    if (request.labels["deliverer/ask"] !== "true" && !request.labels["paseo.parent-agent-id"]) return;
    return { ...request, tools: [...request.tools, askTool] };
  });

  server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
    log("permission", { agent: agent.title, kind: request.kind, name: request.name });
    if (request.kind !== "question") return;
    await paseo.agents.ref(agent.id).respondToPermission({
      requestId: request.id,
      response: { behavior: "deny", message: "Not shown to the human. Ask with the deliverer_ask tool instead." },
    });
  });

  server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
    const ref = paseo.agents.ref(agent.id);
    await ref.refresh();
    log("turn ended", {
      agent: agent.title,
      outcome: outcome.kind,
      open: readBoard(ref.metadata).open?.questions.length ?? 0,
    });
  });

  server.handle(draftRpc, async ({ agentId, roundId, answers }, { paseo }) => {
    const ref = paseo.agents.ref(agentId);
    await ref.refresh();
    const board = readBoard(ref.metadata);
    if (board.open?.id === roundId)
      await ref.setMetadata({ [ASK_KEY]: { ...board, open: { ...board.open, answers } } });
    return { ok: true as const };
  });

  server.handle(sendRpc, async ({ agentId, roundId, answers }, { paseo }) => {
    const ref = paseo.agents.ref(agentId);
    await ref.refresh();
    const { open, past } = readBoard(ref.metadata);
    if (open?.id !== roundId) throw new Error("These questions are no longer open.");
    await ref.setMetadata({ [ASK_KEY]: { open: null, past: [...past, { ...open, answers }] } });
    await ref.send(message(open, answers), { activeTurnBehavior: "queue" });
    return { ok: true as const };
  });

  server.handle(changeRpc, async ({ agentId, roundId, index, answer }, { paseo }) => {
    const ref = paseo.agents.ref(agentId);
    await ref.refresh();
    const board = readBoard(ref.metadata);
    const round = board.past.find(({ id }) => id === roundId);
    const question = round?.questions[index];
    if (!round || !question) throw new Error("This question is gone.");
    const answers = round.answers.map((old, i) => (i === index ? answer : old));
    const past = board.past.map((old) => (old === round ? { ...round, answers } : old));
    await ref.setMetadata({ [ASK_KEY]: { ...board, past } });
    await ref.send(
      `${ANSWERS_START} ${round.number} (changed)\n\n${line(question, answer, index)}\n\n` +
        "This replaces the earlier answer. Rework what followed from it, and ask again where that opens a decision.",
      { activeTurnBehavior: "queue" },
    );
    return { ok: true as const };
  });
}
