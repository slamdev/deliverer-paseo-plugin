import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { rolloutEndingSchema, stageIdSchema } from "./run";
import type { StageId } from "./stages";

// What the human can enter as the result of a stage: one of these. On Work the map that is a ticket that is closed, by
// its reference, or that nothing of the map is left to work. On Merge it is the merge or the ending itself, and on
// Rollout always the ending.
export const RESULT_FIELDS = {
  refine: ["map", "briefing"],
  workTheMap: ["ticket", "complete"],
  spec: ["spec"],
  trim: ["spec"],
  tickets: ["tickets"],
  implement: ["pr", "branch"],
  settle: ["pr", "branch"],
  review: ["pr", "branch"],
  pr: ["pr", "branch"],
  merge: ["merged", "closed"],
  rollout: rolloutEndingSchema.options,
} as const satisfies Record<StageId, readonly string[]>;

export type ResultField = (typeof RESULT_FIELDS)[StageId][number];

const fields = [...new Set(Object.values(RESULT_FIELDS).flat())] as [ResultField, ...ResultField[]];

// Lets the run go on with a result that the human has produced, as after a report. The agents that still work on it are
// stopped, and a stopped run is continued.
export const setResultRpc = defineRpc({
  name: "run.set",
  input: z.object({
    workspaceId: z.string(),
    // The one the human sees, because the run can have moved on since.
    stage: stageIdSchema,
    field: z.enum(fields),
    // As typed. Tickets are one per line, each a reference and a title. Empty for "complete", "merged" and the endings.
    value: z.string(),
  }),
  // Why it was not taken. Not an error, because Paseo wraps the message of one in details of the call.
  output: z.object({ refused: z.string().nullable() }),
});

export const uncommittedFilesRpc = defineRpc({
  name: "run.uncommitted",
  input: z.object({ workspaceId: z.string() }),
  // From the root of the repository, or why they could not be listed.
  output: z.object({ files: z.array(z.string()), failure: z.string().nullable() }),
});
