import { z } from "zod";
import { answerSchema, countQuestions, questionSchema } from "../../shared/questions.ts";
import { STAGE_IDS, type StageId, STAGE_NAMES } from "../../shared/stages.ts";
import type { RefineEnding } from "./works.ts";

// What the harness reads of the file in which the plugin keeps a run.

// `shared/run.ts` has this one as well, but Node can't load it unbundled.
export const stageIdSchema = z.enum(STAGE_IDS);

const anyAgentShape = {
  id: z.string(),
  created: z.boolean(),
  inTurn: z.boolean(),
  lastTurn: z.object({ kind: z.enum(["completed", "failed", "canceled"]), message: z.string().optional() }).optional(),
};

const referenceSchema = z.object({ reference: z.string() });

// What a stage hands on. A reference is the web address of an issue or a pull request.
const reportSchema = z.object({
  briefing: z.string().optional(),
  map: z.string().optional(),
  workable: z.array(referenceSchema).optional(),
  spec: z.string().optional(),
  // Of the spec, from Spec alone.
  title: z.string().optional(),
  tickets: z.array(referenceSchema).optional(),
  pr: z.string().optional(),
  // Without a forge.
  branch: z.string().optional(),
  // Whether Merge handed the PR on as merged.
  merged: z.boolean().optional(),
  // How the run ended, from Rollout, or from Merge if the PR was closed.
  ending: z.string().optional(),
});

const storedRunSchema = z.object({
  stopped: z.boolean().optional(),
  // The run's branch and the folder of its worktree, from the first report on.
  branch: z.string().optional(),
  root: z.string().optional(),
  agents: z.array(
    z.object({
      ...anyAgentShape,
      stage: stageIdSchema,
      ticket: referenceSchema.extend({ title: z.string() }).optional(),
      report: reportSchema.optional(),
      startFaults: z.array(z.object({ title: z.string(), detail: z.string() })).optional(),
      rounds: z.array(
        z.object({
          id: z.string(),
          questions: z.array(questionSchema),
          answers: z.array(answerSchema),
          sent: z.boolean(),
        }),
      ),
      finished: z.boolean(),
      // Traces of Retry and of Set result by hand.
      replaces: z.string().optional(),
      dismissed: z.string().optional(),
      setByHand: z.boolean().optional(),
      children: z.array(z.object({ ...anyAgentShape, title: z.string().nullable(), parentId: z.string() })),
    }),
  ),
});

export type StoredRun = z.infer<typeof storedRunSchema>;
type StageAgent = StoredRun["agents"][number];
export type StoredRound = StageAgent["rounds"][number];

export const parseStoredRun = (content: string): StoredRun => storedRunSchema.parse(JSON.parse(content));

export interface RunAgent {
  id: string;
  // What the Run tab calls it.
  name: string;
  // What its button in the run outline can be called. The only agent of a stage has that of the stage.
  buttons: string[];
  inTurn: boolean;
  state: string;
  // Why it has failed, if it has.
  failure?: string;
}

const nameOf = ({ stage, ticket }: StageAgent) =>
  ticket?.title ?? (stage === "workTheMap" ? "Map agent" : STAGE_NAMES[stage]);

export const nameOfChild = ({ title }: StageAgent["children"][number]) => title ?? "Child agent";

const buttonsOf = (agent: StageAgent) => [...new Set([nameOf(agent), STAGE_NAMES[agent.stage]])];

const openRound = ({ rounds }: StageAgent): StoredRound | undefined => {
  const last = rounds.at(-1);
  return last?.sent ? undefined : last;
};

const failureOf = ({ inTurn, lastTurn }: Pick<StageAgent, "inTurn" | "lastTurn">) =>
  !inTurn && lastTurn?.kind === "failed" ? `its last turn failed: ${lastTurn.message ?? "no reason given"}` : undefined;

function stateOf(agent: StageAgent): string {
  if (agent.finished) return "finished";
  const round = openRound(agent);
  if (round) return `asks ${countQuestions(round.questions.length)}`;
  if (!agent.created) return "starts";
  return agent.inTurn ? "works" : "is in no turn";
}

/** Every agent of the run, each stage agent before its child agents. */
export const agentsOf = ({ agents }: StoredRun): RunAgent[] =>
  agents.flatMap((agent) => {
    const { id, inTurn, startFaults, children } = agent;
    const faults = startFaults?.map(({ title, detail }) => `${title}. ${detail}`).join(" ");
    const failure = faults === undefined ? failureOf(agent) : `it could not be started: ${faults}`;
    return [
      { id, name: nameOf(agent), buttons: buttonsOf(agent), inTurn, state: stateOf(agent), failure },
      ...children.map((child) => ({
        id: child.id,
        name: nameOfChild(child),
        buttons: [nameOfChild(child)],
        inTurn: child.inTurn,
        state: child.inTurn ? "works" : child.created ? "is in no turn" : "starts",
        failure: failureOf(child),
      })),
    ];
  });

export interface OpenRound extends Pick<RunAgent, "name" | "buttons" | "inTurn"> {
  agentId: string;
  round: StoredRound;
}

const openRoundsOf = (agents: StageAgent[]): OpenRound[] =>
  agents.flatMap((agent) => {
    const { id, inTurn } = agent;
    const round = openRound(agent);
    return round ? [{ agentId: id, name: nameOf(agent), buttons: buttonsOf(agent), inTurn, round }] : [];
  });

/** The question rounds that wait for an answer, each with the agent that asks. */
export const openRounds = ({ agents }: StoredRun) => openRoundsOf(agents);

export const ticketAgents = ({ agents }: StoredRun) => agents.filter(({ ticket }) => ticket !== undefined);

/** The open question rounds of ticket agents while another ticket agent is in a turn. */
export function roundsBesideWork(run: StoredRun): OpenRound[] {
  const agents = ticketAgents(run);
  return openRoundsOf(agents).filter(({ agentId }) => agents.some(({ id, inTurn }) => inTurn && id !== agentId));
}

export const findRound = ({ agents }: StoredRun, roundId: string) =>
  agents.flatMap(({ rounds }) => rounds).find(({ id }) => id === roundId);

/** What Spec reported last. */
export const findSpecReport = ({ agents }: StoredRun) =>
  agents.findLast(({ stage, report }) => stage === "spec" && report)?.report;

/** The web address of the pull request that was reported last. */
export const findPr = ({ agents }: StoredRun) => agents.findLast(({ report }) => report?.pr)?.report?.pr;

/** The last report of a briefing or a map, which only Refine hands on. */
export function findRefineEnding({ agents }: StoredRun): { kind: RefineEnding; url?: string } | undefined {
  const report = agents.findLast((agent) => agent.report?.briefing ?? agent.report?.map)?.report;
  if (!report) return undefined;
  return report.briefing === undefined ? { kind: "map", url: report.map } : { kind: "briefing", url: report.briefing };
}

/** The stages that have ended. Work the map has once another stage has started, because its tickets end one by one. */
export const endedStages = ({ agents }: StoredRun): StageId[] => {
  const latest = Math.max(...agents.map(({ stage }) => STAGE_IDS.indexOf(stage)));
  return STAGE_IDS.filter((stage, index) => {
    const ofStage = agents.filter((agent) => agent.stage === stage);
    return (
      ofStage.length > 0 && (index < latest || (stage !== "workTheMap" && ofStage.some(({ finished }) => finished)))
    );
  });
};

/** The stage that has started, once it is this one. A run can skip a stage, so a later one counts too. */
export function findStarted({ agents }: StoredRun, stage: StageId): string | undefined {
  // Not before its first turn, which Stop run could otherwise miss.
  const started = agents
    .filter(({ stage: other }) => STAGE_IDS.indexOf(other) >= STAGE_IDS.indexOf(stage))
    .find(({ inTurn, lastTurn }) => inTurn || lastTurn !== undefined);
  return started && STAGE_NAMES[started.stage];
}
