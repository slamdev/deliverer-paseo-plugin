import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

// `null` in a field is "Provider's choice": the provider listed nothing to choose from.
const rowSchema = z.object({
  provider: z.string(),
  model: z.string().nullable(),
  thinking: z.string().nullable(),
  mode: z.string().nullable(),
});

const rowOrOff = rowSchema.nullable().default(null);

// How thorough Claude's `/code-review` can be. It also takes `ultra`, which is billed separately and which only a human
// may start.
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

export const settingsDocument = defineSettings({
  id: "settings",
  scope: "host",
  version: 1,
  schema: z.object({
    rows: z
      .object({
        default: rowOrOff,
        refine: rowOrOff,
        mapTicket: rowOrOff,
        spec: rowOrOff,
        trim: rowOrOff,
        tickets: rowOrOff,
        implement: rowOrOff,
        settle: rowOrOff,
        review: rowOrOff,
        pr: rowOrOff,
        ship: rowOrOff,
        implementer: rowOrOff,
      })
      .prefault({}),
    // Whether a run has the stage Review, and what it tells its reviewers.
    review: z.object({ isOn: z.boolean().default(false), effort: z.enum(EFFORTS).default("high") }).prefault({}),
    parallelConversations: z.int().min(1).default(2),
    // The skills source where it is not the tried skills.
    skillsDirectory: z.string().nullable().default(null),
  }),
});

export type Settings = z.infer<typeof settingsDocument.schema>;
export type SettingsRow = z.infer<typeof rowSchema>;
export type RowName = keyof Settings["rows"];

export const ROW_LABELS: Record<RowName, string> = {
  default: "Default",
  refine: "Refine",
  mapTicket: "Map ticket",
  spec: "Spec",
  trim: "Trim",
  tickets: "Tickets",
  implement: "Implement",
  settle: "Settle",
  review: "Review",
  pr: "PR",
  ship: "Ship",
  implementer: "Implementer",
};

// The row whose values an agent gets: a row that is off stands for another one.
export function rowNameInEffect(rows: Settings["rows"], name: RowName): RowName {
  if (rows[name]) return name;
  return name === "implementer" && rows.implement ? "implement" : "default";
}

// `null` only while the Default row is not set.
export function rowInEffect(rows: Settings["rows"], name: RowName): SettingsRow | null {
  return rows[rowNameInEffect(rows, name)];
}
