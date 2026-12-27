import type { z } from "zod";
import { RUN, RUN_WITHOUT_SKILL } from "../../shared/first-prompt";
import type { RowName } from "../../shared/settings";
import type { Skills } from "../../shared/skills";
import { STAGE_IDS, type StageId } from "../../shared/stages";
import { agentText, type AgentTextName, type Values } from "../agent-texts";
import type { Reference } from "../references";
import type { Report, StoredAgent, StoredRun } from "../run-store";
import type { Rows } from "../settings-rows";
import { withoutFrontmatter } from "../skills";
import { implement } from "./implement";
import { mapAgent } from "./map-agent";
import { pr } from "./pr";
import { refine } from "./refine";
import { review } from "./review";
import { retryValues } from "./retry";
import { settle } from "./settle";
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

interface StageParts {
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
}

// The handoff suffix as a file in `agent-texts`, with what is filled in there beside what every stage gives.
interface SuffixInFile {
  text: Extract<AgentTextName, `stages/${string}`>;
  // Its child agents have to be created with `rows.children`, and the reviewers under Review with `rows.agent`.
  values(run: StoredRun, rows: Rows, agent: StoredAgent): Values;
}

// The whole handoff suffix, which begins with `RUN`, or with `RUN_WITHOUT_SKILL` where the stage has no skill.
interface SuffixInCode {
  suffix(run: StoredRun, rows: Rows, agent: StoredAgent): string;
}

export type Stage = StageParts & (SuffixInFile | SuffixInCode);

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

// The stage whose agent starts when this one has finished. None after the last stage, and none before and on Work
// the map, whose agents start round by round, until the map is complete.
export function stageAfter({ stage, report }: StoredAgent, reviewIsOn: boolean): StageId | undefined {
  if (report?.map !== undefined || (stage === "workTheMap" && !report?.complete)) return undefined;
  // Without a map, there is none to work.
  const isSkipped = (id: StageId) => id === "workTheMap" || (id === "review" && !reviewIsOn);
  return STAGE_IDS.slice(STAGE_IDS.indexOf(stage) + 1).find((id) => !isSkipped(id));
}

export function handoffSuffix(stage: Stage, run: StoredRun, rows: Rows, agent: StoredAgent): string {
  const hasSkill = stage.skill !== undefined;
  const everyStage = { hasSkill, isFirstStage: stage === refine, ...retryValues(run, agent) };
  if ("text" in stage) return agentText(stage.text, { ...everyStage, ...stage.values(run, rows, agent) });
  // The file with the beginning also holds what an agent that Retry starts has to know, right behind it.
  const start = hasSkill ? RUN : RUN_WITHOUT_SKILL;
  return `${agentText("shared/run", everyStage)}${stage.suffix(run, rows, agent).slice(start.length)}`;
}

export function firstPrompt(stage: Stage, skills: Skills, run: StoredRun, rows: Rows, agent: StoredAgent): string {
  const suffix = handoffSuffix(stage, run, rows, agent);
  const { skill } = stage;
  if (skill === undefined) return suffix;
  const text = skills[skill]?.["SKILL.md"];
  if (text === undefined) throw new Error(`The skill ${skill} is missing`);
  return `${withoutFrontmatter(text)}\n\n---\n\n${suffix}`;
}
