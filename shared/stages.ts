// In the order of a run. One without a map skips Work the map, and one whose switch is off skips Review.
export const STAGE_NAMES = {
  refine: "Refine",
  workTheMap: "Work the map",
  spec: "Spec",
  trim: "Trim",
  tickets: "Tickets",
  implement: "Implement",
  settle: "Settle",
  review: "Review",
  pr: "PR",
} as const;

export type StageId = keyof typeof STAGE_NAMES;

export const STAGE_IDS = Object.keys(STAGE_NAMES) as [StageId, ...StageId[]];
