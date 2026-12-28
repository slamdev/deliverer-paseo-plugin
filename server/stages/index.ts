import type { z } from "zod";
import type { RowName } from "../../shared/settings";
import type { Skills } from "../../shared/skills";
import { reportsLast, STAGE_IDS, type StageId } from "../../shared/stages";
import { agentText, type AgentTextName, type Values } from "../agent-texts";
import type { Reference } from "../references";
import type { Report, StoredAgent, StoredRun } from "../run-store";
import type { Rows } from "../settings-rows";
import { withoutFrontmatter } from "../skills";
import { implement } from "./implement";
import { mapAgent } from "./map-agent";
import { pr } from "./pr";
import { findCode } from "./pr-or-branch";
import { refine } from "./refine";
import { review } from "./review";
import { retryValues } from "./retry";
import { settle } from "./settle";
import { ship } from "./ship";
import { spec } from "./spec";
import { ticketAgent } from "./ticket-agent";
import { tickets } from "./tickets";
import { trim } from "./trim";

// A reference that a stage starts from. The human can correct it when they retry.
export interface Input extends Reference {
  // Tells it from the others.
  id: string;
  label: string;
  // Corrects it for this agent, which is in the run already, and for all that follow.
  correct(run: StoredRun, agent: StoredAgent, value: string): void;
}

export interface Stage {
  // The settings row of its agent.
  row: RowName;
  // The settings row of its child agents, where that is not the stage's own.
  childRow?: RowName;
  // The skill whose text begins its agent's first prompt. Without one, that is the handoff suffix alone.
  skill?: string;
  // What the human sees as its input.
  startedWith(run: StoredRun, agent: StoredAgent): string;
  // The references that it starts from. None where that is the typed work.
  inputs(run: StoredRun, agent: StoredAgent): Input[];
  report: {
    // Its fields, as the agent sees them.
    fields: z.ZodType<Report>;
    // Everything in it that has to be checked before the next stage gets it.
    references(report: Report): Reference[];
  };
  // The handoff suffix: a file in `agent-texts`, and what is filled in there beside what `handoffSuffix` adds.
  text: Extract<AgentTextName, `stages/${string}`>;
  // Its child agents have to be created with `rows.children`, and each reviewer under Review with its row in `rows.reviewers`.
  values(run: StoredRun, rows: Rows, agent: StoredAgent): Values;
}

// Work the map has two, one for each kind of its agents.
export const STAGES = {
  refine,
  ticketAgent,
  mapAgent,
  spec,
  trim,
  tickets,
  implement,
  settle,
  review,
  pr,
  ship,
} satisfies Record<string, Stage>;

export function findStage({ stage, ticket }: Pick<StoredAgent, "stage" | "ticket">): Stage {
  if (stage === "workTheMap") return ticket ? ticketAgent : mapAgent;
  return STAGES[stage];
}

// The settings rows of a stage's agent and of its child agents.
export function rowNamesOf(stage: StageId): { agent: RowName; children: RowName } {
  const { row, childRow = row } = findStage({ stage });
  return { agent: row, children: childRow };
}

// The stage whose agent starts when this one has finished. None where the run ends, and none before and on Work
// the map, whose agents start round by round, until the map is complete.
export function stageAfter({ stage, report }: StoredAgent, reviewIsOn: boolean): StageId | undefined {
  if (reportsLast({ stage, report }) || report?.map !== undefined || (stage === "workTheMap" && !report?.complete))
    return undefined;
  // Without a map, there is none to work.
  const isSkipped = (id: StageId) => id === "workTheMap" || (id === "review" && !reviewIsOn);
  return STAGE_IDS.slice(STAGE_IDS.indexOf(stage) + 1).find((id) => !isSkipped(id));
}

export function handoffSuffix(stage: Stage, run: StoredRun, rows: Rows, agent: StoredAgent): string {
  const recordsAssumptions = stage === implement || stage === settle;
  return agentText(stage.text, {
    hasSkill: stage.skill !== undefined,
    isFirstStage: stage === refine,
    // PR has not reported yet, and will most likely report what it starts from: a PR, or without a forge a branch.
    isLastStage: reportsLast({ stage: agent.stage, report: findCode(run) }),
    recordAssumptions: recordsAssumptions,
    threadsAreAssumptions: recordsAssumptions,
    threadsAreFindings: stage === review,
    threadsAreComments: stage === ship,
    ...retryValues(run, agent),
    ...stage.values(run, rows, agent),
  });
}

export function firstPrompt(stage: Stage, skills: Skills, run: StoredRun, rows: Rows, agent: StoredAgent): string {
  const suffix = handoffSuffix(stage, run, rows, agent);
  const { skill } = stage;
  if (skill === undefined) return suffix;
  const text = skills[skill]?.["SKILL.md"];
  if (text === undefined) throw new Error(`The skill ${skill} is missing`);
  return `${withoutFrontmatter(text)}\n\n---\n\n${suffix}`;
}
