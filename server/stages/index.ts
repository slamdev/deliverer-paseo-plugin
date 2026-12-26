import type { z } from "zod";
import { RUN } from "../../shared/first-prompt";
import type { RowName, SettingsRow } from "../../shared/settings";
import type { Skills } from "../../shared/skills";
import { type Route, ROUTES, type StageId } from "../../shared/stages";
import type { Reference } from "../references";
import type { Report, StoredAgent, StoredRun } from "../run-store";
import { withoutFrontmatter } from "../skills";
import { chart } from "./chart";
import { implement } from "./implement";
import { mapAgent } from "./map-agent";
import { pr } from "./pr";
import { refine } from "./refine";
import { retryText } from "./retry";
import { spec } from "./spec";
import { ticketAgent } from "./ticket-agent";
import { tickets } from "./tickets";

export interface Stage {
  // The settings row of its agent.
  row: RowName;
  // The settings row of its child agents, where that is not the stage's own.
  childRow?: RowName;
  // The skill whose text begins its agent's first prompt.
  skill: string;
  // What the human sees as its input.
  startedWith(run: StoredRun, agent: StoredAgent): string;
  // The handoff suffix. `childRow` is what its child agents have to be created with.
  suffix(run: StoredRun, childRow: SettingsRow, agent: StoredAgent): string;
  report: {
    // Its fields, as the agent sees them.
    fields: z.ZodType<Report>;
    // Everything in it that has to be checked before the next stage gets it.
    references(report: Report): Reference[];
  };
}

// Work the map has two, one for each kind of its agents.
export const STAGES = {
  refine,
  chart,
  ticketAgent,
  mapAgent,
  spec,
  tickets,
  implement,
  pr,
} satisfies Record<string, Stage>;

export function findStage({ stage, ticket }: Pick<StoredAgent, "stage" | "ticket">): Stage {
  if (stage === "workTheMap") return ticket ? ticketAgent : mapAgent;
  return STAGES[stage];
}

// The stage whose agent starts when this one has finished. None after the last stage of the route, and none before and on
// Work the map, whose agents start round by round, until the map is complete.
export function stageAfter(route: Route, { stage, report }: StoredAgent): StageId | undefined {
  if (report?.map !== undefined || (stage === "workTheMap" && !report?.complete)) return undefined;
  const stages: readonly StageId[] = ROUTES[route];
  // Without a map, there is none to work.
  return stages.slice(stages.indexOf(stage) + 1).find((id) => id !== "workTheMap");
}

export function firstPrompt(
  { skill, suffix }: Stage,
  skills: Skills,
  run: StoredRun,
  childRow: SettingsRow,
  agent: StoredAgent,
): string {
  const text = skills[skill]?.["SKILL.md"];
  if (text === undefined) throw new Error(`The skill ${skill} is missing`);
  // Every suffix begins with this text, and what a fresh agent has to know follows it.
  const rest = suffix(run, childRow, agent).slice(RUN.length);
  return `${withoutFrontmatter(text)}\n\n---\n\n${RUN}${retryText(run, agent)}${rest}`;
}
