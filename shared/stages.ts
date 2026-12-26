export const STAGE_NAMES = {
  refine: "Refine",
  spec: "Spec",
  tickets: "Tickets",
  implement: "Implement",
  pr: "PR",
} as const;

export type StageId = keyof typeof STAGE_NAMES;

// Each route's stages, in order.
export const ROUTES = {
  simple: ["refine", "spec", "tickets", "implement", "pr"],
} as const satisfies Record<string, readonly StageId[]>;

export type Route = keyof typeof ROUTES;
