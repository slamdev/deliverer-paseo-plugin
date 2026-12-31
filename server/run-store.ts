import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { answerSchema, questionSchema } from "../shared/questions";
import { reasonOf } from "../shared/reason-of";
import {
  endingSchema,
  type Reason,
  reasonSchema,
  skillsSchema,
  stageIdSchema,
  ticketTypeSchema,
  usesSchema,
} from "../shared/run";
import { REVIEWER_IDS, rowSchema } from "../shared/settings";
import { STAGE_NAMES } from "../shared/stages";

// Every object here is loose, so that a field which only a newer version of the plugin knows survives when this one
// writes the run.

const storedQuestionSchema = questionSchema
  .loose()
  .extend({ options: z.array(questionSchema.shape.options.unwrap().element.loose()).optional() });

const storedRoundSchema = z.looseObject({
  id: z.string(),
  questions: z.array(storedQuestionSchema),
  // The answers so far, one for each question.
  answers: z.array(answerSchema.loose()),
  sent: z.boolean(),
});

// What an agent reported. Each stage has fields of its own among these.
const reportSchema = z.looseObject({
  briefing: z.string().optional(),
  map: z.string().optional(),
  // The tickets of the map that can be worked now.
  workable: z
    .array(
      z.looseObject({
        reference: z.string(),
        title: z.string(),
        type: ticketTypeSchema,
        // Only for a task: whether an agent can do it alone.
        withoutUser: z.boolean().optional(),
      }),
    )
    .optional(),
  // What became of an agent's ticket, and why if it was not closed.
  outcome: z.enum(["closed", "handed back"]).optional(),
  reason: z.string().optional(),
  // Whether nothing of the map is left to work.
  complete: z.boolean().optional(),
  spec: z.string().optional(),
  // Of the spec. Missing if the human set the result by hand or an earlier version stored it.
  title: z.string().optional(),
  tickets: z.array(z.looseObject({ reference: z.string(), title: z.string() })).optional(),
  pr: z.string().optional(),
  branch: z.string().optional(),
  merged: z.literal(true).optional(),
  ending: endingSchema.optional(),
});

// `copy` names their copy in the plugin's data folder.
const [tried, ownDirectory] = skillsSchema.options;
const ownSkillsSchema = ownDirectory.loose().extend({ copy: z.string() });
const storedSkillsSchema = z.discriminatedUnion("from", [tried.loose().extend({ copy: z.string() }), ownSkillsSchema]);

const lastTurnSchema = z.looseObject({
  kind: z.enum(["completed", "failed", "canceled"]),
  message: z.string().optional(),
  // Whether Claude had begun that turn by itself, for example when a command had ended. Paseo calls it completed also when
  // the human stopped it.
  byItself: z.boolean().optional(),
  // Paseo's code of the failure. A turn that failed without the plugin has none, because Paseo's client doesn't tell it.
  // Nor has the failure that Continue stores for an agent that its message didn't reach. The plugin's own is "held", for
  // an agent that Paseo could not open for a message, which it hands on with the next one.
  code: z.string().optional(),
});

// What became of an agent's own agents that it has to know.
const ofItsAgentsSchema = z.looseObject({
  // Whether that is so because the human stopped the run and has continued it.
  wasStopped: z.boolean(),
  workspacesGone: z.boolean(),
  branches: z.array(z.string()),
  agentsContinue: z.array(z.looseObject({ child: z.string(), childId: z.string() })),
  unstarted: z.array(z.string()),
  // Those that Continue could not reach.
  unreached: z.array(z.string()),
});

// A message of the plugin.
const outgoingSchema = z.looseObject({
  // Paseo takes a message once, however often it is sent with the same id.
  id: z.string(),
  text: z.string(),
  // Whether Paseo has it and still has to hand it to the agent.
  waits: z.boolean().optional(),
  // What is true again if it doesn't arrive.
  before: z.looseObject({
    lastTurn: lastTurnSchema.optional(),
    byHuman: z.boolean().optional(),
    // The round that it sent.
    sentRound: z.string().optional(),
    openAnswer: z.boolean().optional(),
    // What it told of the agent's own agents.
    ofItsAgents: ofItsAgentsSchema.optional(),
    // The answer that it changed.
    changed: z
      .looseObject({
        roundId: z.string(),
        question: z.number(),
        from: answerSchema.loose(),
        to: answerSchema.loose(),
      })
      .optional(),
  }),
});

// What is noted about every agent of a run.
const anyAgentShape = {
  id: z.string(),
  // Whether Paseo has it. The run knows its agent first.
  created: z.boolean(),
  // Whether one of its turns has begun and not ended.
  inTurn: z.boolean(),
  // How the last one ended, with the provider's message if it failed.
  lastTurn: lastTurnSchema.optional(),
  // The same of a later one that went by without the plugin while its run was stopped or no longer waited for it. It takes
  // the place of `lastTurn` once a stopped run goes on, because until then the agent would seem to have finished what it
  // was stopped at. `turnIdBefore` is the `endedTurnId` that it replaced.
  unheardTurn: lastTurnSchema.extend({ turnId: z.string(), turnIdBefore: z.string().optional() }).optional(),
  // Paseo's id of the last one that has ended. A turn that Paseo's restart cuts off never ends for Paseo. In the file,
  // `unheardTurn` doesn't count here, for the sake of older versions.
  endedTurnId: z.string().optional(),
  // The plugin's messages that the agent has not got yet, in order. What Paseo has not confirmed is sent again after a
  // restart.
  sending: z.array(outgoingSchema).optional(),
  // Whether its last turn, or the one that runs, answers what the human wrote in the chat.
  byHuman: z.boolean().optional(),
  // What the human wrote in the chat that has not reached a turn yet, in order. Paseo puts one that is to `steer` into the
  // turn that runs or is about to begin, and one that is `queued` waits for the end of that turn.
  humanWrote: z.array(z.looseObject({ id: z.string(), how: z.enum(["direct", "steer", "queued"]) })).optional(),
  // Whether something that the human wrote went into its last turn, or the one that runs, after that had begun. If Claude
  // is already writing its last text then, it begins one more turn for that by itself.
  heard: z.boolean().optional(),
  // Whether its first turn ended before it had taken in its first prompt. Its provider doesn't know the prompt then,
  // although Paseo shows it.
  promptLost: z.boolean().optional(),
  // What it has to be told about its own agents, because a message with that didn't reach it.
  ofItsAgents: ofItsAgentsSchema.optional(),
  // Whether Stop run found it at work: in a turn, or waiting for a child agent or a command.
  stoppedAtWork: z.boolean().optional(),
  // Whether its turn goes on although the plugin tried to stop it.
  notStopped: z.boolean().optional(),
  // What it works with, or did last.
  uses: usesSchema.loose().optional(),
  // Whether one of its turns has begun and ended, also by a restart or a close, which leave neither an id nor a lasting
  // `lastTurn`. `false` once a first one has ended that never began, for which Paseo can still tell an id.
  turnHasEnded: z.boolean().optional(),
  // The highest running total of its session, in US dollars, that its provider has told. Missing until there is one.
  cost: z.number().optional(),
  // Whether a lower total than that has come in since. Its session then counts anew, so the cost lacks a part for good.
  costFell: z.boolean().optional(),
  // Which turn has brought no total since the last one: the running one, or one that has ended, after which the cost lacks
  // a part until the next total. Missing where none has, and for an agent that an earlier version stored, of which nobody
  // knows.
  costLacks: z.enum(["running turn", "ended turn"]).optional(),
  // When the run took it up. Missing for one from before this was stored, which never gets times. All moments are in
  // milliseconds.
  startedAt: z.number().optional(),
  // When its elapsed time ended, if it has.
  endedAt: z.number().optional(),
  // Its turns, in order. One without an end is still open. The id is Paseo's, where the hook of its end had one.
  turns: z
    .array(z.looseObject({ beganAt: z.number(), endedAt: z.number().optional(), id: z.string().optional() }))
    .optional(),
};

const storedChildSchema = z.looseObject({
  ...anyAgentShape,
  // The stage agent, or another of its child agents. Paseo forgets it when that one is archived.
  parentId: z.string(),
  title: z.string().nullable(),
  // Where it was started. Paseo can still rename the branch of a new workspace.
  workspaceId: z.string().nullable(),
  branch: z.string().nullable(),
  // Whether it was stopped because its workspace was cleared.
  cleared: z.boolean().optional(),
});

const knownBranchSchema = z.looseObject({
  name: z.string(),
  // The commit it began at and when, which Git keeps when a branch is renamed. It tells a branch from another one that has
  // or had the same name. `null` where Git no longer knows.
  created: z.string().nullable(),
  // Whether it was created for the child workspace or in it. Any other may be the human's and is never deleted.
  isOwn: z.boolean(),
  // Whether a commit that was made in the child workspace is on it and was not in the run's branch yet. Only such a one is
  // named when it isn't merged.
  hasWork: z.boolean(),
});

const storedChildWorkspaceSchema = z.looseObject({
  id: z.string(),
  directory: z.string(),
  // The root of its worktree. The project can be a folder inside it, which an agent can rename.
  root: z.string(),
  // Whether Paseo created that folder, and so deletes it with the last workspace in it.
  isWorktree: z.boolean(),
  // Whether it did so for this workspace. If not, the folder can hold what the human did there.
  isMade: z.boolean(),
  // Whether that is the run's own folder. Such a one is only archived, and only after the run's own workspace.
  isRunFolder: z.boolean().optional(),
  // When the workspace was created, in seconds.
  since: z.number(),
  // The folder that all worktrees of its repository share, which outlives this one. `null` without Git.
  repository: z.string().nullable(),
  // Every branch that work done in it can be on, with the names from the last look.
  branches: z.array(knownBranchSchema),
  // Whether it is to be cleared, until that is done.
  clearing: z.boolean().optional(),
  // Why it could not be cleared.
  kept: z.string().optional(),
  // Its branches with work that were not fully in the run's branch at the last look.
  unmerged: z.array(z.string()).optional(),
  // The commit of Paseo's copy of `paseo.json`, which lets Paseo archive the workspace, until that is taken back. The
  // branch is `null` where none was checked out.
  copyCommit: z.looseObject({ branch: z.string().nullable(), before: z.string(), after: z.string() }).optional(),
});

// A ticket of the run's map.
const storedTicketSchema = z.looseObject({
  reference: z.string(),
  title: z.string(),
  type: ticketTypeSchema,
  // Whether it counts towards the cap on parallel conversations.
  needsHuman: z.boolean(),
});

const reviewerFields = { name: z.string(), row: rowSchema.loose() };
const storedReviewerSchema = z.discriminatedUnion("kind", [
  z.looseObject({ kind: z.enum(REVIEWER_IDS), ...reviewerFields }),
  z.looseObject({ kind: z.literal("custom"), ...reviewerFields, prompt: z.string() }),
]);

export const FORMAT = 1;

const storedRunSchema = z.looseObject({
  format: z.literal(FORMAT),
  workspaceId: z.string(),
  work: z.string(),
  // The human's own, where the settings named a directory at the start. They serve every stage.
  skills: ownSkillsSchema.optional(),
  // The branch that was checked out at the start. Paseo can rename it before the first report.
  startedOn: z.string().optional(),
  // The branch that holds the run's work, from the first report on.
  branch: z.string().optional(),
  // What tells that one from another branch with its name, if Git knows. Before the first report, that of `startedOn`.
  branchCreated: z.string().optional(),
  // The repository's folder on this machine, where reported paths start. From the first report on too.
  root: z.string().optional(),
  // Whether the human stopped it and has not continued it since.
  stopped: z.boolean().optional(),
  // Workable tickets of the map that wait for their start, in the order they were reported.
  waitingTickets: z.array(storedTicketSchema).optional(),
  childWorkspaces: z.array(storedChildWorkspaceSchema).optional(),
  // Ids of agents that another one took the place of before Paseo had them. Paseo can still have been creating one, and
  // it is archived when it turns up.
  givenUp: z.array(z.string()).optional(),
  // Stage agents, in the order they were started. A stage without one has not started.
  agents: z.array(
    z.looseObject({
      ...anyAgentShape,
      stage: stageIdSchema,
      // What a ticket agent works on.
      ticket: storedTicketSchema.optional(),
      // What was written to the agent whose place it took because that one had lost its first prompt.
      unheard: z.array(z.string()).optional(),
      // The id of the agent whose place it took through Retry.
      replaces: z.string().optional(),
      // Whether it was handed the answers that the human had given to that one.
      withAnswers: z.boolean().optional(),
      // What the human corrected in the references that it starts from. This counts as reported for all that follows.
      corrected: reportSchema.optional(),
      // Why the run no longer waits for it. Its chat stays, and what it reports or asks from then on doesn't count.
      dismissed: z.enum(["replaced", "set by hand"]).optional(),
      // Whether it was told so.
      knowsDismissed: z.boolean().optional(),
      // Whether the human set its report. One that was stopped after its own report has that one.
      setByHand: z.boolean().optional(),
      // What it started with, and works with until its end.
      skills: storedSkillsSchema,
      // Only for Review: the reviewers that were on when it started. They hold until its end, whatever the settings say
      // then.
      reviewers: z.array(storedReviewerSchema).optional(),
      // Why it could not be started.
      startFaults: z.array(reasonSchema.loose()).optional(),
      // Its question rounds, in order. The last one is open if it isn't sent. An earlier one that isn't sent never
      // reached the agent, which had asked again before the sending failed.
      rounds: z.array(storedRoundSchema),
      // Whether it was reminded since the human last wrote or answered.
      reminded: z.boolean().optional(),
      // Whether it waits for a background command that ends with Paseo.
      waitsForCommand: z.boolean().optional(),
      watchesPr: z.boolean().optional(),
      // What it calls the human for at the moment, as far as they were notified of it.
      told: z.array(z.string()).optional(),
      report: reportSchema.optional(),
      // There while it has not fully answered what the human wrote, answered or changed. Only counts after its report.
      openAnswer: z.boolean().optional(),
      // References of workable tickets in its report that were closed or handed back before its turn ended.
      closedSince: z.array(z.string()).optional(),
      // Whether a report was refused because of uncommitted files, which happens once.
      heardOfFiles: z.boolean().optional(),
      // Whether it has reported and that turn has ended, which starts the next stage. Later turns don't change it.
      finished: z.boolean(),
      // Every child agent that it or one of these started, in the order they were started.
      children: z.array(storedChildSchema),
    }),
  ),
});

export type StoredRun = z.infer<typeof storedRunSchema>;
export type StoredAgent = StoredRun["agents"][number];
export type StoredChild = StoredAgent["children"][number];
export type AnyAgent = StoredAgent | StoredChild;
export type StoredChildWorkspace = z.infer<typeof storedChildWorkspaceSchema>;
export type KnownBranch = z.infer<typeof knownBranchSchema>;
export type StoredTicket = z.infer<typeof storedTicketSchema>;
export type StoredSkills = z.infer<typeof storedSkillsSchema>;
export type Report = z.infer<typeof reportSchema>;
export type StoredRound = StoredAgent["rounds"][number];
export type Outgoing = z.infer<typeof outgoingSchema>;
export type OfItsAgents = z.infer<typeof ofItsAgentsSchema>;

// Whether the run has gone on without what it would have reported.
export const isLeftOut = ({ dismissed, report }: StoredAgent) => dismissed !== undefined && report === undefined;

// Whether this stage agent and its child agents work only when the human writes to them.
export const isHalted = ({ stopped = false }: StoredRun, { dismissed }: StoredAgent) =>
  stopped || dismissed !== undefined;

// What the human knows an agent by.
export const nameOf = ({ stage, ticket }: StoredAgent) =>
  ticket?.title ?? (stage === "workTheMap" ? "Map agent" : STAGE_NAMES[stage]);

export function openRound({ rounds }: StoredAgent): StoredRound | undefined {
  const last = rounds.at(-1);
  return last?.sent ? undefined : last;
}

export const isStageAgent = (agent: StoredAgent | StoredChild): agent is StoredAgent => !("parentId" in agent);

// Whether something is on its way to an agent that it has not got yet.
export const hasMail = ({ sending, humanWrote }: StoredAgent | StoredChild) =>
  sending !== undefined || humanWrote !== undefined;

export const withChildren = (agent: StoredAgent): (StoredAgent | StoredChild)[] => [agent, ...agent.children];

// What the human knows a child agent by.
export const nameOfChild = ({ title }: StoredChild) => title ?? "Child agent";

export const findAgent = (run: StoredRun | undefined, agentId: string) => run?.agents.find(({ id }) => id === agentId);

// The stage agent that has this id, or this child agent.
export const findStageAgent = (run: StoredRun | undefined, agentId: string) =>
  run?.agents.find(({ id, children }) => id === agentId || children.some((child) => child.id === agentId));

export const findAnyAgent = (run: StoredRun | undefined, agentId: string) =>
  run?.agents.flatMap(withChildren).find(({ id }) => id === agentId);

// The run as it was when this agent started.
export const asOf = (run: StoredRun, { id }: StoredAgent): StoredRun => ({
  ...run,
  agents: run.agents.slice(0, run.agents.findIndex((agent) => agent.id === id) + 1),
});

// However it became so. Nothing on Work the map starts from then on.
export const isMapComplete = ({ agents }: StoredRun) => agents.some(({ report }) => report?.complete);

// What a stage before has reported in this field, if any has, with the human's corrections.
export const findHandedOn = <Field extends keyof Report>({ agents }: StoredRun, field: Field): Report[Field] =>
  agents
    .flatMap(({ corrected, report }) => [corrected?.[field], report?.[field]])
    .findLast((value) => value !== undefined);

// The same where one has to have reported it.
export function handedOn<Field extends keyof Report>(run: StoredRun, field: Field): NonNullable<Report[Field]> {
  const value = findHandedOn(run, field);
  if (value === undefined || value === null) throw new Error(`No agent of this run has reported "${String(field)}"`);
  return value;
}

export interface RunStore {
  // Why this version cannot read the file of a run, by workspace. Nothing else here knows these runs, so nothing can
  // change their files: a version that can read them finds them as they were.
  unreadable: ReadonlyMap<string, Reason>;
  all(): StoredRun[];
  // By its workspace, because a workspace has one run at most.
  get(workspaceId: string): StoredRun | undefined;
  // Also by a child agent.
  findByAgent(agentId: string): StoredRun | undefined;
  add(run: StoredRun): void;
  // Stores what `edit` does to the run, and returns the run after it. `edit` cannot wait, so no other change comes in
  // between.
  change(workspaceId: string, edit: (run: StoredRun) => void): StoredRun;
  // The same for one stage agent. Does nothing for any other, because Paseo's events tell of every agent.
  changeAgent(agentId: string, edit: (agent: StoredAgent, run: StoredRun) => void): void;
  // The same for a stage agent or a child agent.
  changeAnyAgent(agentId: string, edit: (agent: StoredAgent | StoredChild, run: StoredRun) => void): void;
  // Calls back after every change that is stored.
  subscribe(listener: (workspaceId: string) => void): () => void;
  // Stores nothing from now on. When the plugin stops, Paseo breaks off what it was asked for, and that is no failure:
  // the next start takes it up again.
  close(): void;
}

const newerSchema = z.looseObject({ format: z.number().gt(FORMAT) });

const damaged = (file: string, why: string): { why: Reason } => ({
  why: {
    title: "The file of this run is damaged",
    detail: `${why}\n\nIf you have a backup of ${file}, put it back and reload the plugin.`,
    inSettings: false,
  },
});

function readRun(file: string): { run: StoredRun } | { why: Reason } {
  let content: unknown;
  try {
    content = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return damaged(file, reasonOf(error));
  }
  const newer = newerSchema.safeParse(content);
  if (newer.success) {
    return {
      why: {
        title: "A newer version of the plugin stored this run",
        detail: `It has format ${newer.data.format}, and this version reads format ${FORMAT}. Update the plugin, and the run is there again.`,
        inSettings: false,
      },
    };
  }
  const { data, error } = storedRunSchema.safeParse(content);
  if (data) return { run: data };
  // One is enough to show what kind of damage it is.
  const [issue] = error.issues;
  return damaged(file, [issue?.path.join("."), issue?.message].filter(Boolean).join(": "));
}

// The plugin stores the end of every open turn when it stops. One that is open in a file was cut off by a crash, and nobody
// knows how long it went on. Its beginning is still the last that is known of the agent.
function cutOpenTurns({ agents }: StoredRun): void {
  for (const turn of agents.flatMap(withChildren).flatMap(({ turns = [] }) => turns)) turn.endedAt ??= turn.beganAt;
}

// An older version of the plugin stores no end of the elapsed time, and keeps the start that this one has stored.
function addMissingEnds({ agents }: StoredRun): void {
  for (const agent of agents.flatMap(withChildren)) {
    const hasEnded = isStageAgent(agent)
      ? agent.finished || agent.dismissed !== undefined
      : !agent.inTurn && agent.lastTurn !== undefined;
    if (!hasEnded || agent.startedAt === undefined) continue;
    agent.endedAt ??= agent.turns?.at(-1)?.endedAt ?? agent.startedAt;
  }
}

// An older version of the plugin doesn't know `unheardTurn`, and finds out how such a turn ended only while `endedTurnId`
// differs from the id that Paseo names. So the file keeps the one before.
function toFile(run: StoredRun): StoredRun {
  const stored = structuredClone(run);
  for (const agent of stored.agents.flatMap(withChildren)) {
    const { unheardTurn, endedTurnId } = agent;
    if (unheardTurn && unheardTurn.turnId === endedTurnId) agent.endedTurnId = unheardTurn.turnIdBefore;
  }
  return stored;
}

// Takes that back, unless an older version has noted a later turn.
function fromFile({ agents }: StoredRun): void {
  for (const agent of agents.flatMap(withChildren)) {
    const { unheardTurn, endedTurnId } = agent;
    if (unheardTurn && unheardTurn.turnIdBefore === endedTurnId) agent.endedTurnId = unheardTurn.turnId;
  }
}

const fileNameOf = (workspaceId: string) => `${encodeURIComponent(workspaceId)}.json`;

// Whose run a file in the folder is, or `null` for one that the store didn't name, such as a copy.
function workspaceOfFile(name: string): string | null {
  try {
    const workspaceId = decodeURIComponent(path.basename(name, ".json"));
    return fileNameOf(workspaceId) === name ? workspaceId : null;
  } catch {
    // It has a `%` that encodes nothing.
    return null;
  }
}

export function openRunStore(dataDir: string): RunStore {
  const folder = path.join(dataDir, "runs");
  mkdirSync(folder, { recursive: true });
  const listeners = new Set<(workspaceId: string) => void>();
  const runs = new Map<string, StoredRun>();
  const unreadable = new Map<string, Reason>();
  for (const name of readdirSync(folder)) {
    const workspaceId = workspaceOfFile(name);
    if (workspaceId === null) continue;
    const read = readRun(path.join(folder, name));
    if ("why" in read) unreadable.set(workspaceId, read.why);
    // A copy can also have a name that the store could have given.
    else if (read.run.workspaceId === workspaceId) runs.set(workspaceId, read.run);
  }
  runs.forEach(fromFile);
  runs.forEach(cutOpenTurns);
  runs.forEach(addMissingEnds);

  // The workspace of each agent's run. A search through all runs that were ever stored would be too slow, because it is
  // needed for each agent several times during a start.
  const workspaceOf = new Map<string, string>();
  function index({ workspaceId, agents }: StoredRun): void {
    for (const { id } of agents.flatMap(withChildren)) workspaceOf.set(id, workspaceId);
  }
  runs.forEach(index);

  let isClosed = false;
  function save(run: StoredRun): void {
    if (isClosed) return;
    const file = path.join(folder, fileNameOf(run.workspaceId));
    // Renamed into place, so that a crash leaves the old file or the new one, and never half of one.
    writeFileSync(`${file}.new`, JSON.stringify(toFile(run), null, 2));
    renameSync(`${file}.new`, file);
    runs.set(run.workspaceId, run);
    index(run);
    for (const listener of listeners) listener(run.workspaceId);
  }

  function findByAgent(agentId: string): StoredRun | undefined {
    const run = runs.get(workspaceOf.get(agentId) ?? "");
    // An agent that never started can have been given another id.
    return findStageAgent(run, agentId) && run;
  }

  function change(workspaceId: string, edit: (run: StoredRun) => void): StoredRun {
    const run = structuredClone(runs.get(workspaceId));
    if (!run) throw new Error(`Workspace ${workspaceId} has no run that this version can read`);
    edit(run);
    save(run);
    return run;
  }

  return {
    unreadable,
    all: () => [...runs.values()],
    get: (workspaceId) => runs.get(workspaceId),
    findByAgent,
    add(run) {
      if (runs.has(run.workspaceId) || unreadable.has(run.workspaceId))
        throw new Error(`Workspace ${run.workspaceId} already has a run`);
      save(run);
    },
    change,
    changeAgent(agentId, edit) {
      const run = findByAgent(agentId);
      if (!run || !findAgent(run, agentId)) return;
      change(run.workspaceId, (current) => {
        const agent = findAgent(current, agentId);
        if (agent) edit(agent, current);
      });
    },
    changeAnyAgent(agentId, edit) {
      const run = findByAgent(agentId);
      if (!run) return;
      change(run.workspaceId, (current) => {
        const stageAgent = findStageAgent(current, agentId);
        const child = stageAgent?.children.find(({ id }) => id === agentId);
        if (stageAgent) edit(child ?? stageAgent, current);
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      isClosed = true;
    },
  };
}
