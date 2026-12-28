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
const reviewerSchema = z.object({ isOn: z.boolean().default(false), row: rowOrOff });
const customReviewerSchema = reviewerSchema.extend({
  id: z.string(),
  name: z.string().trim().default(""),
  prompt: z.string().trim().default(""),
});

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
    review: z
      .object({
        codeReview: reviewerSchema.prefault({}),
        securityReview: reviewerSchema.prefault({}),
        // In the order they were added.
        custom: z.array(customReviewerSchema).default([]),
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
type Reviewers = Settings["review"];
export type CustomReviewer = Reviewers["custom"][number];
// Claude's two, each of which runs a command that only Claude has.
export type ReviewerId = Exclude<keyof Reviewers, "custom">;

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

// What the human sees as a custom reviewer's name, also while they have given it none.
export const shownName = ({ name }: Pick<CustomReviewer, "name">) => name.trim() || "New reviewer";

// `row` is `null` only where the stored file was edited by hand.
export type ActiveReviewer =
  | { kind: ReviewerId; name: string; row: SettingsRow | null }
  | { kind: "custom"; name: string; prompt: string; row: SettingsRow | null };

// The reviewers that are on. A run has the stage Review if there is at least one.
export const activeReviewers = (review: Reviewers): ActiveReviewer[] => [
  ...REVIEWER_IDS.filter((id) => review[id].isOn).map((id) => ({
    kind: id,
    name: REVIEWER_NAMES[id],
    row: review[id].row,
  })),
  ...review.custom
    .filter(({ isOn }) => isOn)
    .map(({ name, prompt, row }) => ({ kind: "custom" as const, name, prompt, row })),
];

// What keeps a custom reviewer that is on from working, beside its row.
export function customReviewerFaults(review: Reviewers, { name, prompt }: CustomReviewer) {
  const inOneCase = (text: string) => text.trim().toLowerCase();
  // Another one that is off takes no name, but Claude's two always do.
  const taken = [...Object.values(REVIEWER_NAMES), ...review.custom.filter(({ isOn }) => isOn).map((one) => one.name)];
  const same = taken.filter((other) => inOneCase(other) === inOneCase(name));
  const hasNoName = name.trim() === "";
  return {
    hasNoName,
    // As the first one with it has it.
    sharedName: !hasNoName && same.length > 1 ? (same[0] ?? null) : null,
    hasNoPrompt: prompt.trim() === "",
  };
}

// The row whose values an agent gets: a row that is off stands for another one.
export function rowNameInEffect(rows: Settings["rows"], name: RowName): RowName {
  if (rows[name]) return name;
  return name === "implementer" && rows.implement ? "implement" : "default";
}

// `null` only while the Default row is not set.
export function rowInEffect(rows: Settings["rows"], name: RowName): SettingsRow | null {
  return rows[rowNameInEffect(rows, name)];
}
