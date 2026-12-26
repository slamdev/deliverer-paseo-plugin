import type { z } from "zod";
import type { RowName, SettingsRow } from "../../shared/settings";
import type { Skills } from "../../shared/skills";
import { type Route, ROUTES, type StageId } from "../../shared/stages";
import type { Reference } from "../references";
import type { Report, StoredRun } from "../run-store";
import { withoutFrontmatter } from "../skills";
import { implement } from "./implement";
import { pr } from "./pr";
import { refine } from "./refine";
import { spec } from "./spec";
import { tickets } from "./tickets";

export interface Stage {
  // The settings row of its agent.
  row: RowName;
  // The settings row of its child agents, where that is not the stage's own.
  childRow?: RowName;
  // The skill whose text begins its agent's first prompt.
  skill: string;
  // What the human sees as its input.
  startedWith(run: StoredRun): string;
  // The handoff suffix. `childRow` is what its child agents have to be created with.
  suffix(run: StoredRun, childRow: SettingsRow): string;
  report: {
    // Its fields, as the agent sees them.
    fields: z.ZodType<Report>;
    // Everything in it that has to be checked before the next stage gets it.
    references(report: Report): Reference[];
  };
}

export const STAGES: Partial<Record<StageId, Stage>> = { refine, spec, tickets, implement, pr };

export function findStage(id: StageId): Stage {
  const stage = STAGES[id];
  if (!stage) throw new Error(`This version of the plugin has no stage "${id}"`);
  return stage;
}

// None after the last stage of the route, nor where this version of the plugin lacks the next one.
export function stageAfter(route: Route, id: StageId): StageId | undefined {
  const stages: readonly StageId[] = ROUTES[route];
  const next = stages[stages.indexOf(id) + 1];
  return next && STAGES[next] && next;
}

export function firstPrompt({ skill, suffix }: Stage, skills: Skills, run: StoredRun, childRow: SettingsRow): string {
  const text = skills[skill]?.["SKILL.md"];
  if (text === undefined) throw new Error(`The skill ${skill} is missing`);
  return `${withoutFrontmatter(text)}\n\n---\n\n${suffix(run, childRow)}`;
}
