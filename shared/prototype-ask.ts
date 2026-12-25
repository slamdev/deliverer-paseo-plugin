// PROTOTYPE, throwaway: how an agent's questions reach the human.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const ASK_KEY = "deliverer.questions";
export const ANSWERS_START = "Answers to round";

export const questionSchema = z.object({
  title: z.string().describe("A few words that name the decision."),
  body: z
    .string()
    .describe(
      "The question and everything the human needs to decide it, in Markdown: context, trade-offs, a table where it helps. The human may read only this.",
    ),
  options: z
    .array(z.object({ label: z.string(), detail: z.string().optional() }))
    .optional()
    .describe("The possible answers, when there are distinct ones. The human can always answer in their own words."),
  multiple: z.boolean().optional().describe("True when several options can be chosen together."),
  recommended: z
    .string()
    .describe("Your recommended answer. When it is one of the options, exactly that option's label."),
  why: z.string().optional().describe("Why you recommend it, in one sentence."),
});
export type Question = z.infer<typeof questionSchema>;

export const answerSchema = z.object({ picks: z.array(z.string()), text: z.string() });
export type Answer = z.infer<typeof answerSchema>;

export const roundSchema = z.object({
  id: z.string(),
  number: z.number(),
  questions: z.array(questionSchema),
  answers: z.array(answerSchema),
});
export type Round = z.infer<typeof roundSchema>;

export const boardSchema = z.object({ open: roundSchema.nullable(), past: z.array(roundSchema) });
export type Board = z.infer<typeof boardSchema>;

const target = { agentId: z.string(), roundId: z.string(), answers: z.array(answerSchema) };
const ok = z.object({ ok: z.literal(true) });
export const draftRpc = defineRpc({ name: "questions.draft", input: z.object(target), output: ok });
export const sendRpc = defineRpc({ name: "questions.send", input: z.object(target), output: ok });
export const changeRpc = defineRpc({
  name: "questions.change",
  input: z.object({ agentId: z.string(), roundId: z.string(), index: z.number(), answer: answerSchema }),
  output: ok,
});

export const isAnswered = (answer: Answer | undefined) =>
  answer !== undefined && (answer.picks.length > 0 || answer.text.trim() !== "");

export const answerText = ({ picks, text }: Answer) => [picks.join(", "), text.trim()].filter(Boolean).join(" - ");
