/** The works of docs/tech/whole-run-sheet.md, each under its own heading there, and what Refine has to end in. */
export const WORKS = {
  rooms: { ending: "briefing" },
  calendar: { ending: "map" },
} as const satisfies Record<string, { ending: "briefing" | "map" }>;

export type Work = keyof typeof WORKS;
