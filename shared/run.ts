import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { roundSchema } from "./questions";
import { type Route, ROUTES } from "./stages";

export const routeSchema = z.enum(Object.keys(ROUTES) as [Route, ...Route[]]);

const agentSchema = z.object({
  id: z.string(),
  // What the stage began with: the typed work, or what the stage before it reported.
  startedWith: z.string(),
  // Whether Paseo has it, so that there is a chat to show.
  created: z.boolean(),
  // Why the agent could not be started.
  error: z.string().nullable(),
  // Its open question round.
  round: roundSchema.nullable(),
});

const stageSchema = z.object({
  name: z.string(),
  // None as long as the stage has not started.
  agents: z.array(agentSchema),
});

// A run as the client part shows it, worked out by the server part.
const runSchema = z.object({
  work: z.string(),
  // All stages of the route, in order.
  stages: z.array(stageSchema),
});

export type RunView = z.infer<typeof runSchema>;
export type AgentView = z.infer<typeof agentSchema>;

export const startRunRpc = defineRpc({
  name: "run.start",
  input: z.object({ workspaceId: z.string(), route: routeSchema, work: z.string().min(1) }),
  // Why nothing was started. Not an error, because Paseo wraps the message of one in details of the call.
  output: z.object({ refused: z.string().nullable() }),
});

export const runSubscription = defineSubscription({
  name: "run.watch",
  input: z.object({ workspaceId: z.string() }),
  // Always the whole run, at the start and after every change. `null` while the workspace has none.
  event: z.object({ run: runSchema.nullable() }),
});
