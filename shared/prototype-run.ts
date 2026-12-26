// PROTOTYPE, throwaway: what the Run tab looks like.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const RUN_KEY = "deliverer.run";
export const PROMPT_START = "<!-- deliverer -->";

export const routeSchema = z.enum(["simple", "complex"]);
export type Route = z.infer<typeof routeSchema>;

export const STAGES = {
  simple: ["Refine", "Spec", "Tickets", "Implement", "PR"],
  complex: ["Chart", "Work the map", "Spec", "Tickets", "Implement", "PR"],
} as const;

const runAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  // What a ticket agent works on; absent for a stage's only agent.
  type: z.string().optional(),
  result: z.string().optional(),
  error: z.string().optional(),
});
export type RunAgent = z.infer<typeof runAgentSchema>;

const stageSchema = z.object({
  name: z.string(),
  agents: z.array(runAgentSchema),
  waiting: z.array(z.object({ name: z.string(), type: z.string() })),
  done: z.boolean(),
});
export type Stage = z.infer<typeof stageSchema>;

export const runSchema = z.object({
  route: routeSchema,
  work: z.string(),
  stopped: z.boolean(),
  stages: z.array(stageSchema),
});
export type Run = z.infer<typeof runSchema>;

const refusalSchema = z.object({
  title: z.string(),
  detail: z.string(),
  action: z.enum(["settings", "route", "none"]),
});
export type Refusal = z.infer<typeof refusalSchema>;

export const startRpc = defineRpc({
  name: "run.start",
  input: z.object({ workspaceId: z.string(), route: routeSchema, work: z.string(), again: z.boolean() }),
  output: z.object({ refused: z.array(refusalSchema) }),
});
