import type { Route } from "../../shared/stages.ts";

/** The works of docs/tech/whole-run-sheet.md, each under its own heading there, and what the first stage has to make of it. */
export const WORKS = {
  rooms: { route: "simple", ending: "briefing" },
  calendar: { route: "complex", ending: "map" },
} as const satisfies Record<string, { route: Route; ending: "briefing" | "map" }>;

export type Work = keyof typeof WORKS;
