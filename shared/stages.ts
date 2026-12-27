export const STAGE_NAMES = {
  refine: "Refine",
  chart: "Chart",
  workTheMap: "Work the map",
  spec: "Spec",
  trim: "Trim",
  tickets: "Tickets",
  implement: "Implement",
  pr: "PR",
} as const;

export type StageId = keyof typeof STAGE_NAMES;

// Every route that the human can name.
export const ROUTE_NAMES = { simple: "Simple", complex: "Complex" } as const;

// A run without a map skips Work the map.
export const ROUTES = {
  simple: ["refine", "workTheMap", "spec", "trim", "tickets", "implement", "pr"],
  complex: ["chart", "workTheMap", "spec", "trim", "tickets", "implement", "pr"],
} as const satisfies Record<keyof typeof ROUTE_NAMES, readonly StageId[]>;

export type Route = keyof typeof ROUTES;
