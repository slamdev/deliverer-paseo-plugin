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
        tickets: rowOrOff,
        implement: rowOrOff,
        pr: rowOrOff,
        implementer: rowOrOff,
      })
      .prefault({}),
    parallelConversations: z.int().min(1).default(2),
  }),
});

export type Settings = z.infer<typeof settingsDocument.schema>;
export type SettingsRow = z.infer<typeof rowSchema>;
export type RowName = keyof Settings["rows"];

// What a row that is off stands for. `null` only while the Default row is not set.
export function rowInEffect(rows: Settings["rows"], name: RowName): SettingsRow | null {
  return rows[name] ?? (name === "implementer" ? rows.implement : null) ?? rows.default;
}
