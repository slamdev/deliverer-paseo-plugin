import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// The descriptions are for the agent that asks.
export const questionSchema = z.object({
  title: z.string().min(1).describe("A few words that name the decision."),
  body: z
    .string()
    .min(1)
    .describe(
      "The question in Markdown, with everything the user needs to decide it: context, trade-offs, a table where it helps. The user may read only this. Leave out the options: they are shown below it.",
    ),
  options: z
    .array(z.object({ label: z.string().min(1), detail: z.string().optional() }))
    .optional()
    .describe("The possible answers, if there are distinct ones. The user can always answer in their own words."),
  multiple: z.boolean().optional().describe("Whether several options can be chosen together."),
  recommended: z
    .string()
    .min(1)
    .describe(
      "Your recommended answer. If it is one of the options, the label of that option, character for character.",
    ),
  why: z.string().optional().describe("Why you recommend it, in one sentence."),
});

export const answerSchema = z.object({
  // The labels of the chosen options.
  picks: z.array(z.string()),
  // The human's own words, or a remark on what they chose.
  text: z.string(),
});

export const roundSchema = z.object({
  id: z.string(),
  // Counts the agent's rounds, from 1.
  number: z.number(),
  questions: z.array(questionSchema),
  // One for each question, also for those that are not answered yet.
  answers: z.array(answerSchema),
});

export type Question = z.infer<typeof questionSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type RoundView = z.infer<typeof roundSchema>;

export const isAnswered = ({ picks, text }: Answer) => picks.length > 0 || text.trim() !== "";

export const answerText = ({ picks, text }: Answer) => [picks.join(", "), text.trim()].filter(Boolean).join(" - ");

// The options as the question sheet shows them, in that order. An agent can recommend something else, such as two of the
// options. That needs an entry too, to agree with it.
export function shownOptions({ options = [], recommended }: Pick<Question, "options" | "recommended">) {
  return options.some(({ label }) => label === recommended) ? options : [{ label: recommended }, ...options];
}

export const countQuestions = (count: number) => (count === 1 ? "1 question" : `${count} questions`);

const target = { agentId: z.string(), roundId: z.string() };
// Why nothing was done.
const output = z.object({ refused: z.string().nullable() });

export const saveAnswersRpc = defineRpc({
  name: "answers.save",
  // One for each question, `null` where this device has nothing new: another device may have.
  input: z.object({ ...target, answers: z.array(answerSchema.nullable()) }),
  output,
});

// Sends the answers that are saved.
export const sendAnswersRpc = defineRpc({ name: "answers.send", input: z.object(target), output });

// Sends the agent a new answer to a question of a round that was sent, which had one already.
export const changeAnswerRpc = defineRpc({
  name: "answers.change",
  // `question` counts from 0.
  input: z.object({ ...target, question: z.number(), answer: answerSchema.refine(isAnswered) }),
  output,
});

const answersTo = (number: number, what: string) => `Answers to round ${number} (${what})`;

// How the messages with answers begin.
export const sentHeading = (number: number, given: number, all: number) => answersTo(number, `${given} of ${all}`);
export const changedHeading = (number: number) => answersTo(number, "changed");

// The number of the round whose answers a message in a chat brought its agent, or `null` for any other message, such as
// a change. A chat keeps the messages of older versions.
export function readSentHeading(message: string): number | null {
  const number = /^Answers to round (\d+) \(\d+ of \d+\)\n\n/.exec(message)?.[1];
  return number === undefined ? null : Number(number);
}
