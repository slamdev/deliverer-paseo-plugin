import type { RowName, SettingsRow } from "../../shared/settings";
import type { StageId } from "../../shared/stages";
import type { StoredRun } from "../run-store";
import { triedSkills, withoutFrontmatter } from "../skills";
import { refine } from "./refine";

export interface Stage {
  // The settings row of its agent.
  row: RowName;
  // The skill whose text begins its agent's first prompt.
  skill: string;
  // What the human sees as its input.
  startedWith(run: StoredRun): string;
  // The handoff suffix.
  suffix(run: StoredRun, row: SettingsRow): string;
}

const STAGES: Partial<Record<StageId, Stage>> = { refine };

export function findStage(id: StageId): Stage {
  const stage = STAGES[id];
  if (!stage) throw new Error(`This version of the plugin has no stage "${id}"`);
  return stage;
}

export function firstPrompt({ skill, suffix }: Stage, run: StoredRun, row: SettingsRow): string {
  const text = triedSkills.skills[skill]?.["SKILL.md"];
  if (text === undefined) throw new Error(`The skill ${skill} is missing`);
  return `${withoutFrontmatter(text)}\n\n---\n\n${suffix(run, row)}`;
}
