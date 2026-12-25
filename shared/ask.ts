import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const ASK_KEY = "deliverer.ask";

export const questionSchema = z.object({
  question: z.string(),
  options: z.array(z.object({ label: z.string(), detail: z.string().optional() })),
  recommended: z.number().int().optional(),
});

export const askSchema = z.object({
  id: z.string(),
  status: z.enum(["open", "answered"]),
  // Whether the tool call stays open for the answer, or the turn ends and the answer is a new prompt.
  delivery: z.enum(["wait", "end"]),
  surface: z.enum(["row", "footer", "panel"]),
  questions: z.array(questionSchema),
  answers: z.array(z.string()).optional(),
});

export type Ask = z.infer<typeof askSchema>;

export const answerRpc = defineRpc({
  name: "ask.answer",
  input: z.object({ agentId: z.string(), id: z.string(), answers: z.array(z.string()) }),
  output: z.object({ via: z.enum(["tool-result", "prompt"]) }),
});
