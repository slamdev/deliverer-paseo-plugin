import { rowInEffect, type Settings, type SettingsRow } from "../shared/settings";
import type { StageId } from "../shared/stages";
import type { StoredSettings } from "./parts";
import { rowNamesOf } from "./stages";

export interface Rows {
  agent: SettingsRow;
  children: SettingsRow;
  // Of `/code-review`, for the reviewers under Review.
  effort: Settings["review"]["effort"];
}

// Whether a run that moves on from Settle now gets Review.
export const isReviewOn = (settings: StoredSettings) => settings.status === "ready" && settings.values.review.isOn;

// The settings of a stage's agent and of its child agents. None while the Default row is not set.
export function rowsFor(settings: StoredSettings, id: StageId): Rows | null {
  if (settings.status !== "ready") return null;
  const { rows, review } = settings.values;
  const names = rowNamesOf(id);
  const agent = rowInEffect(rows, names.agent);
  const children = rowInEffect(rows, names.children);
  return agent && children && { agent, children, effort: review.effort };
}
