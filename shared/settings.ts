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

export const settingsDocument = defineSettings({
  id: "settings",
  scope: "host",
  version: 1,
  schema: z.object({
    rows: z
      .object({
        default: rowOrOff,
        refine: rowOrOff,
        chart: rowOrOff,
        mapTicket: rowOrOff,
        spec: rowOrOff,
        trim: rowOrOff,
        tickets: rowOrOff,
        implement: rowOrOff,
        settle: rowOrOff,
        pr: rowOrOff,
        implementer: rowOrOff,
      })
      .prefault({}),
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
  chart: "Chart",
  mapTicket: "Map ticket",
  spec: "Spec",
  trim: "Trim",
  tickets: "Tickets",
  implement: "Implement",
  settle: "Settle",
  pr: "PR",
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
