import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

// `null` in a field is "Provider's choice": the provider listed nothing to choose from.
export const rowSchema = z.object({
  provider: z.string(),
  model: z.string().nullable(),
  thinking: z.string().nullable(),
  mode: z.string().nullable(),
});

const rowOrOff = rowSchema.nullable().default(null);

// Its row is filled in when the human first switches it on, and stays when they switch it off.
const reviewerSchema = z.object({ isOn: z.boolean().default(false), row: rowOrOff }).prefault({});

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
    review: z.object({ codeReview: reviewerSchema, securityReview: reviewerSchema }).prefault({}),
    parallelConversations: z.int().min(1).default(2),
    // The skills source where it is not the tried skills.
    skillsDirectory: z.string().nullable().default(null),
  }),
});

export type Settings = z.infer<typeof settingsDocument.schema>;
export type SettingsRow = z.infer<typeof rowSchema>;
export type RowName = keyof Settings["rows"];
export type ReviewerId = keyof Settings["review"];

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

export const REVIEWER_NAMES: Record<ReviewerId, string> = {
  codeReview: "Code review",
  securityReview: "Security review",
};

export const REVIEWER_IDS = Object.keys(REVIEWER_NAMES) as ReviewerId[];

export interface ActiveReviewer {
  kind: ReviewerId;
  name: string;
  // `null` only where the stored file was edited by hand.
  row: SettingsRow | null;
}

// The reviewers that are on. A run has the stage Review if there is at least one.
export const activeReviewers = (review: Settings["review"]): ActiveReviewer[] =>
  REVIEWER_IDS.filter((id) => review[id].isOn).map((id) => ({
    kind: id,
    name: REVIEWER_NAMES[id],
    row: review[id].row,
  }));

// The row whose values an agent gets: a row that is off stands for another one.
export function rowNameInEffect(rows: Settings["rows"], name: RowName): RowName {
  if (rows[name]) return name;
  return name === "implementer" && rows.implement ? "implement" : "default";
}

// `null` only while the Default row is not set.
export function rowInEffect(rows: Settings["rows"], name: RowName): SettingsRow | null {
  return rows[rowNameInEffect(rows, name)];
}
