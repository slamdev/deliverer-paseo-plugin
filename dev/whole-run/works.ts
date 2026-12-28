/** What Refine can end in. */
export type RefineEnding = "briefing" | "map";

/** The works of docs/tech/whole-run-sheet.md, each under its own heading there, and what Refine has to end in. */
export const WORKS = {
  rooms: "briefing",
  calendar: "map",
} as const satisfies Record<string, RefineEnding>;

export type Work = keyof typeof WORKS;
