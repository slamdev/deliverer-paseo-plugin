export const STAGE_NAMES = {
  refine: "Refine",
  spec: "Spec",
  tickets: "Tickets",
  implement: "Implement",
  pr: "PR",
} as const;

export type StageId = keyof typeof STAGE_NAMES;

// Every route that the human can name.
export const ROUTE_NAMES = { simple: "Simple", complex: "Complex" } as const;

// The stages of each route that this version of the plugin can run, in order.
export const ROUTES = {
  simple: ["refine", "spec", "tickets", "implement", "pr"],
} as const satisfies Partial<Record<keyof typeof ROUTE_NAMES, readonly StageId[]>>;

export type Route = keyof typeof ROUTES;
