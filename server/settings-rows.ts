import { type ActiveReviewer, activeReviewers, rowInEffect, type SettingsRow } from "../shared/settings";
import type { StageId } from "../shared/stages";
import type { StoredSettings } from "./parts";
import { rowNamesOf } from "./stages";

export interface Rows {
  agent: SettingsRow;
  children: SettingsRow;
  // Of the reviewers that are on. Only Review has any.
  reviewers: (ActiveReviewer & { row: SettingsRow })[];
}

// Whether a run that moves on from Settle now gets Review.
export const isReviewOn = (settings: StoredSettings) =>
  settings.status === "ready" && activeReviewers(settings.values.review).length > 0;

// The settings of a stage's agent, of its child agents and of its reviewers. None while the Default row is not set.
export function rowsFor(settings: StoredSettings, id: StageId): Rows | null {
  if (settings.status !== "ready") return null;
  const { rows, review } = settings.values;
  const names = rowNamesOf(id);
  const agent = rowInEffect(rows, names.agent);
  const children = rowInEffect(rows, names.children);
  const reviewers =
    id === "review"
      ? activeReviewers(review).flatMap(({ row, ...reviewer }) => (row ? [{ ...reviewer, row }] : []))
      : [];
  return agent && children && { agent, children, reviewers };
}
