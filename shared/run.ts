import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { roundSchema } from "./questions";
import { PHASE_NAMES, STAGE_IDS, STAGE_NAMES } from "./stages";

export const stageIdSchema = z.enum(STAGE_IDS);

export const reasonSchema = z.object({
  title: z.string(),
  // What exactly is wrong, and how to repair it.
  detail: z.string(),
  // Whether it is repaired in the plugin's settings.
  inSettings: z.boolean(),
  // The workspace of the run that it is about, unless that is the one the human is in.
  run: z.string().optional(),
});

export type Reason = z.infer<typeof reasonSchema>;

// "waiting" is waiting for the human. The one that needs them most comes first.
export const agentStates = ["failed", "waiting", "running", "stopped", "finished"] as const;

// Where an agent's skills came from.
export const skillsSchema = z.discriminatedUnion("from", [
  // The full hash and the date of the commit.
  z.object({ from: z.literal("tried"), commit: z.string(), date: z.string() }),
  z.object({ from: z.literal("directory"), directory: z.string() }),
]);

export type SkillsView = z.infer<typeof skillsSchema>;

// What an agent works with, by the ids of Paseo. What is not known is missing.
export const usesSchema = z.object({
  provider: z.string(),
  model: z.string().optional(),
  // The thinking level.
  thinking: z.string().optional(),
});

export type Uses = z.infer<typeof usesSchema>;

// Both in whole minutes, rounded down. Never moments, because the clock of a phone can differ from the server's.
const timesSchema = z.object({ working: z.number(), elapsed: z.number() });

export type Times = z.infer<typeof timesSchema>;

const costSchema = z.object({
  // In US dollars. Missing where no agent's cost is known.
  dollars: z.number().optional(),
  // Whether no agent lacks its cost or a part of it.
  isComplete: z.boolean(),
});

export type Cost = z.infer<typeof costSchema>;

// Of a phase and of the whole run.
const statsSchema = z.object({
  // Missing for an agent from before they were stored, and for a line that counts no other.
  times: timesSchema.optional(),
  // Missing as well until the first turn of an agent that it counts has ended.
  cost: costSchema.optional(),
});

const statsWithUsesSchema = statsSchema.extend({
  // What it works with now or did last. Of a stage, each different one of its stage agents once, in the order they started.
  uses: z.array(usesSchema),
});

export type StatsView = z.infer<typeof statsSchema>;
export type StatsWithUsesView = z.infer<typeof statsWithUsesSchema>;

const childSchema = z.object({
  id: z.string(),
  name: z.string(),
  // Missing until something is known.
  stats: statsWithUsesSchema.optional(),
  state: z.enum(agentStates),
  // 1 for one that the stage agent started, 2 for a child agent of that one, and so on.
  depth: z.number(),
  // Only while it is stopped at a usage limit and the run still needs it. Its state is "failed" then.
  atUsageLimit: z.boolean().optional(),
});

// How a run with a PR ended.
export const endingSchema = z.enum(["shipped", "unverified", "failed", "closed"]);

export type Ending = z.infer<typeof endingSchema>;

// Only Merge reports `closed`.
export const rolloutEndingSchema = endingSchema.exclude(["closed"]);

export const ENDING_NAMES: Record<Ending, string> = {
  shipped: "Shipped",
  unverified: "Merged, rollout not verified",
  failed: "Merged, rollout failed",
  closed: "PR closed",
};

// What the badge and the notification of a finished run say. The summary has words of its own for a run without an ending,
// which is one without a forge.
export const nameOfEnd = (ending: Ending | null | undefined) => (ending ? ENDING_NAMES[ending] : "Branch ready");

export const ticketTypeSchema = z.enum(["research", "prototype", "grilling", "task"]);

// A ticket of the map.
const ticketSchema = z.object({ reference: z.string(), title: z.string(), type: ticketTypeSchema });

const agentSchema = z.object({
  id: z.string(),
  // What the Run tab calls it: a stage agent has the name of its stage, and a ticket agent the title of its ticket.
  name: z.string(),
  // As for a child agent.
  stats: statsWithUsesSchema.optional(),
  // Only for a ticket agent.
  ticketType: ticketTypeSchema.optional(),
  // Whether a fresh agent took its place through Retry. The run no longer waits for it, and its chat stays.
  replaced: z.boolean().optional(),
  // Only while a fresh agent can take its place: what the human decides about that.
  retry: z
    .object({
      // How many open questions this closes, also while the run is stopped and so hides them.
      questions: z.number(),
      // How many answers of the human can be handed over.
      answers: z.number(),
      // What it starts from and can be corrected. The typed work can't, so it is not among them.
      references: z.array(z.object({ id: z.string(), label: z.string(), value: z.string() })),
    })
    .optional(),
  state: z.enum(agentStates),
  // Only while it has an open permission prompt of its own, which can be after it has finished.
  needsPermission: z.boolean().optional(),
  // What the stage began with: the typed work, or what the stage before it reported.
  startedWith: z.string(),
  skills: skillsSchema,
  // Whether Paseo has it, so that there is a chat to show.
  created: z.boolean(),
  // Only if the run has gone on without it. Nothing more of it counts then.
  dismissed: z.boolean().optional(),
  // Only if the human set its result by hand, or that of its whole stage.
  setByHand: z.boolean().optional(),
  // Why it has failed, if it has, also before the run was stopped.
  failure: z.array(reasonSchema),
  // Its open question round. None while the run is stopped, although the round and its answers are kept.
  round: roundSchema.nullable(),
  // Those whose answers it was sent, in order.
  sentRounds: z.array(roundSchema),
  // Its child agents and theirs, each after the one that started it.
  children: z.array(childSchema),
});

const stageSchema = z.object({
  name: z.enum(STAGE_NAMES),
  state: z.enum([...agentStates, "not started"]),
  // Missing until something is known.
  stats: statsWithUsesSchema.optional(),
  // None as long as the stage has not started.
  agents: z.array(agentSchema),
  // Only if the human set its result by hand. On Work the map that is the end of the map, and not of one ticket.
  setByHand: z.boolean().optional(),
  // Only on Work the map: the workable tickets without an agent so far, in the order they will start.
  waitingTickets: z.array(ticketSchema).optional(),
});

// What a run has produced. A reference is the web address of an issue or the path of a file.
const summarySchema = z.object({
  // The repository's folder, where the paths start. The workspace can be a folder below it.
  root: z.string(),
  // How it ended. `null` without a forge, where the run ends with a branch.
  ending: endingSchema.nullable(),
  // The web address of the one that was to be merged, or `null` as above.
  pr: z.string().nullable(),
  branch: z.string().nullable(),
  // One of the two: a map unless there was none.
  briefing: z.string().nullable(),
  map: z.string().nullable(),
  spec: z.string(),
  tickets: z.array(z.object({ reference: z.string(), title: z.string() })),
});

// What clearing the child workspaces has left, because deleting it could lose work.
const leftoversSchema = z.object({
  // The folder of each workspace that stays, and why.
  workspaces: z.array(z.object({ directory: z.string(), why: z.string() })),
  // The branches that are not fully merged into the run's branch.
  branches: z.array(z.string()),
});

// What the human can set the result of by hand: the stage that the run waits for, and on Work the map also its tickets.
const settableSchema = z.object({
  stage: stageIdSchema,
  // The names of all agents and child agents that would be stopped with the whole stage.
  working: z.array(z.string()),
  // Those of the map that are not reported yet, also the ones that wait to start.
  tickets: z.array(z.object({ reference: z.string(), title: z.string(), working: z.array(z.string()) })),
});

// A run as the client part shows it, worked out by the server part.
const runSchema = z.object({
  work: z.string(),
  // In order. Work the map only once there is a map.
  stages: z.array(stageSchema),
  // Missing until something is measured, as is each phase.
  stats: statsSchema.optional(),
  phaseStats: z.partialRecord(z.enum(PHASE_NAMES), statsSchema).optional(),
  // Only if there are any.
  leftovers: leftoversSchema.optional(),
  // Only while the run is stopped: the names of the agents that go on although they were to stop.
  stopped: z.object({ notStopped: z.array(z.string()) }).optional(),
  // Only while a child agent that the run still needs is stopped at a usage limit.
  childAtUsageLimit: z.boolean().optional(),
  // Missing while there is nothing to set.
  settable: settableSchema.optional(),
  // Only once the run is finished.
  summary: summarySchema.nullable(),
});

export type RunView = z.infer<typeof runSchema>;
export type Leftovers = z.infer<typeof leftoversSchema>;
export type Settable = z.infer<typeof settableSchema>;
export type Summary = z.infer<typeof summarySchema>;
export type AgentView = z.infer<typeof agentSchema>;
export type ChildView = z.infer<typeof childSchema>;
export type AgentState = AgentView["state"];
export type StageView = RunView["stages"][number];
export type StageState = StageView["state"];

export const startRunRpc = defineRpc({
  name: "run.start",
  input: z.object({ workspaceId: z.string(), work: z.string().min(1) }),
  // Every reason why nothing was started, or none after a start. Not an error, because Paseo wraps the message of one in
  // details of the call.
  output: z.object({ reasons: z.array(reasonSchema) }),
});

// Does nothing in a run that is stopped or finished already. Returns before the agents have stopped, because one that
// doesn't obey takes longer than a call may.
export const stopRunRpc = defineRpc({
  name: "run.stop",
  input: z.object({ workspaceId: z.string() }),
  output: z.object({}),
});

// Lets every agent that was stopped at work or has failed go on. Does nothing in any other run. Returns before the agents
// work again.
export const continueRunRpc = defineRpc({
  name: "run.continue",
  input: z.object({ workspaceId: z.string() }),
  // Why the run cannot go on, for example because another one is at work in its folder.
  output: z.object({ refused: z.string().nullable() }),
});

// Replaces a stage agent that has not reported with a fresh one, which carries on from what is there. A run that was
// stopped is continued with it. Returns before the replaced agent has stopped.
export const retryRpc = defineRpc({
  name: "run.retry",
  input: z.object({
    agentId: z.string(),
    // Whether the fresh agent gets the answers that the human has given.
    withAnswers: z.boolean(),
    // The references that the human has changed. They hold for all later stages too.
    corrections: z.array(z.object({ id: z.string(), value: z.string() })),
  }),
  // Why nothing was done, for example what is wrong with a correction.
  output: z.object({ refused: z.string().nullable() }),
});

// What is known of a run whose file this version of the plugin cannot read.
const unreadableRunSchema = z.object({
  // Why, and what helps.
  reasons: z.array(reasonSchema),
  // As Paseo knows them, each one before its child agents.
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      // 0 for an agent of the plugin, 1 for a child agent of it, and so on.
      depth: z.number(),
    }),
  ),
});

export type UnreadableRun = z.infer<typeof unreadableRunSchema>;

export const runSubscription = defineSubscription({
  name: "run.watch",
  input: z.object({ workspaceId: z.string() }),
  // Always the whole run, at the start and after every change. `null` while the workspace has none.
  event: z.object({
    run: runSchema.nullable(),
    // Only for a workspace whose run cannot be read. `run` is `null` then.
    unreadable: unreadableRunSchema.optional(),
  }),
});

// Where a run stands, in as few words as a badge has room for.
const standingSchema = z.object({
  workspaceId: z.string(),
  // The name of the stage that it has reached, or "Run" where that cannot be read.
  stage: z.string(),
  // "finished" is said of the whole run.
  state: z.enum(agentStates),
  // Only of a finished run, and not without a forge.
  ending: endingSchema.optional(),
  // How many questions are open, of all its agents together.
  questions: z.number(),
  // The ids of its child workspaces, if it has any.
  childWorkspaces: z.array(z.string()).optional(),
});

export type Standing = z.infer<typeof standingSchema>;

export const allRunsSubscription = defineSubscription({
  name: "runs.watch",
  input: z.object({}),
  // Every run at the start, and then each one that has changed, with `isChange`.
  event: z.object({ runs: z.array(standingSchema), isChange: z.boolean().optional() }),
});

// What a notification carries, so that a tap on it opens the Run tab.
export const notificationDataSchema = z.object({ workspaceId: z.string() });

export type NotificationData = z.infer<typeof notificationDataSchema>;
