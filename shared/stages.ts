export const STAGE_NAMES = {
  refine: "Refine",
  chart: "Chart",
  workTheMap: "Work the map",
  spec: "Spec",
  trim: "Trim",
  tickets: "Tickets",
  implement: "Implement",
  settle: "Settle",
  pr: "PR",
} as const;

export type StageId = keyof typeof STAGE_NAMES;

// Every route that the human can name.
export const ROUTE_NAMES = { simple: "Simple", complex: "Complex" } as const;

export const ROUTES = {
  simple: ["refine", "spec", "trim", "tickets", "implement", "settle", "pr"],
  complex: ["chart", "workTheMap", "spec", "trim", "tickets", "implement", "settle", "pr"],
} as const satisfies Record<keyof typeof ROUTE_NAMES, readonly StageId[]>;

export type Route = keyof typeof ROUTES;
