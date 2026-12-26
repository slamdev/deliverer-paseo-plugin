import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { answerSchema, questionSchema } from "../shared/questions";
import { reasonSchema, routeSchema, skillsSchema, ticketTypeSchema } from "../shared/run";
import { type StageId, STAGE_NAMES } from "../shared/stages";

// Loose, so that a field which only a newer version of the plugin knows survives when this one writes the run.
const storedRoundSchema = z.looseObject({
  id: z.string(),
  questions: z.array(questionSchema.loose()),
  // The answers so far, one for each question.
  answers: z.array(answerSchema.loose()),
  sent: z.boolean(),
});

// What an agent reported. Each stage has fields of its own among these. Loose for the same reason.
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
  spec: z.string().optional(),
  tickets: z.array(z.looseObject({ reference: z.string(), title: z.string() })).optional(),
  pr: z.string().optional(),
  branch: z.string().optional(),
});

// Loose for the same reason. `copy` names their copy in the plugin's data folder.
const [tried, ownDirectory] = skillsSchema.options;
const ownSkillsSchema = ownDirectory.loose().extend({ copy: z.string() });
const storedSkillsSchema = z.discriminatedUnion("from", [tried.loose().extend({ copy: z.string() }), ownSkillsSchema]);

// What is noted about every agent of a run.
const anyAgentShape = {
  id: z.string(),
  // Whether Paseo has it. The run knows its agent first.
  created: z.boolean(),
  // Whether one of its turns has begun and not ended.
  inTurn: z.boolean(),
  // How the last one ended, with the provider's message if it failed.
  lastTurn: z
    .looseObject({ kind: z.enum(["completed", "failed", "canceled"]), message: z.string().optional() })
    .optional(),
};

// Loose for the same reason.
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

// Loose for the same reason.
const storedChildWorkspaceSchema = z.looseObject({
  id: z.string(),
  directory: z.string(),
  // Whether Paseo created that folder, and so deletes it with the workspace.
  isWorktree: z.boolean(),
  // The folder that all worktrees of its repository share, which outlives this one. `null` without Git.
  repository: z.string().nullable(),
  // Every branch that was seen checked out in it. Each can have another name by now.
  branches: z.array(z.string()),
  // Whether it is to be cleared, until that is done.
  clearing: z.boolean().optional(),
  // Why it could not be cleared.
  kept: z.string().optional(),
  // Its branches that were not fully in the run's branch at the last look.
  unmerged: z.array(z.string()).optional(),
});

// A ticket of the run's map. Loose for the same reason.
const storedTicketSchema = z.looseObject({
  reference: z.string(),
  title: z.string(),
  type: ticketTypeSchema,
  // Whether it counts towards the cap on parallel conversations.
  needsHuman: z.boolean(),
});

// Loose for the same reason.
const storedRunSchema = z.looseObject({
  format: z.literal(1),
  workspaceId: z.string(),
  route: routeSchema,
  work: z.string(),
  // The human's own, where the settings named a directory at the start. They serve every stage.
  skills: ownSkillsSchema.optional(),
  // The branch that holds the run's work, from the first report on. Before that, Paseo can still rename it.
  branch: z.string().optional(),
  // The repository's folder on this machine, where reported paths start. From the first report on too.
  root: z.string().optional(),
  // Workable tickets of the map that wait for their start, in the order they were reported.
  waitingTickets: z.array(storedTicketSchema).optional(),
  childWorkspaces: z.array(storedChildWorkspaceSchema).optional(),
  // Stage agents, in the order they were started. A stage without one has not started.
  agents: z.array(
    z.looseObject({
      ...anyAgentShape,
      stage: z.enum(Object.keys(STAGE_NAMES) as [StageId, ...StageId[]]),
      // What a ticket agent works on.
      ticket: storedTicketSchema.optional(),
      // What it started with, and works with until its end.
      skills: storedSkillsSchema,
      // Why it could not be started.
      startFaults: z.array(reasonSchema.loose()).optional(),
      // Its question rounds, in order. The last one is open if it isn't sent. An earlier one that isn't sent never
      // reached the agent, which had asked again before the sending failed.
      rounds: z.array(storedRoundSchema),
      // Which turn begins, or began, with a message that the human wrote in the chat.
      byHuman: z.enum(["next turn", "last turn"]).optional(),
      // Whether it was reminded since the human last wrote or answered.
      reminded: z.boolean().optional(),
      // What it calls the human for at the moment, as far as they were notified of it.
      told: z.array(z.string()).optional(),
      report: reportSchema.optional(),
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
export type StoredChildWorkspace = z.infer<typeof storedChildWorkspaceSchema>;
export type StoredTicket = z.infer<typeof storedTicketSchema>;
export type StoredSkills = z.infer<typeof storedSkillsSchema>;
export type Report = z.infer<typeof reportSchema>;
export type StoredRound = StoredAgent["rounds"][number];

// What the human knows an agent by.
export const nameOf = ({ stage, ticket }: StoredAgent) => ticket?.title ?? STAGE_NAMES[stage];

export function openRound({ rounds }: StoredAgent): StoredRound | undefined {
  const last = rounds.at(-1);
  return last?.sent ? undefined : last;
}

// A stage agent by its own id.
export const findAgent = (run: StoredRun | undefined, agentId: string) => run?.agents.find(({ id }) => id === agentId);

// The stage agent that has this id, or this child agent.
export const findStageAgent = (run: StoredRun | undefined, agentId: string) =>
  run?.agents.find(({ id, children }) => id === agentId || children.some((child) => child.id === agentId));

// What a stage before has reported in this field.
export function handedOn<Field extends keyof Report>({ agents }: StoredRun, field: Field): NonNullable<Report[Field]> {
  const value = agents.findLast(({ report }) => report?.[field] !== undefined)?.report?.[field];
  if (value === undefined || value === null) throw new Error(`No agent of this run has reported "${String(field)}"`);
  return value;
}

// What the last agent of a stage has reported.
export function reportOf({ agents }: StoredRun, stage: StageId): Report {
  const report = agents.findLast((agent) => agent.stage === stage && agent.report)?.report;
  if (!report) throw new Error(`The stage "${stage}" of this run has not reported`);
  return report;
}

export interface RunStore {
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
  changeAnyAgent(agentId: string, edit: (agent: StoredAgent | StoredChild) => void): void;
  // Calls back after every change that is stored.
  subscribe(listener: (workspaceId: string) => void): () => void;
}

export function openRunStore(dataDir: string): RunStore {
  const folder = path.join(dataDir, "runs");
  mkdirSync(folder, { recursive: true });
  const listeners = new Set<(workspaceId: string) => void>();
  const runs = new Map<string, StoredRun>();
  for (const name of readdirSync(folder).filter((file) => file.endsWith(".json"))) {
    const file = path.join(folder, name);
    const { data, error } = storedRunSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    // The plugin doesn't start then, so that nothing writes over the file.
    if (error) throw new Error(`Cannot read the run in ${file}: ${error.message}`);
    runs.set(data.workspaceId, data);
  }

  function save(run: StoredRun): void {
    const file = path.join(folder, `${encodeURIComponent(run.workspaceId)}.json`);
    // Renamed into place, so that a crash leaves the old file or the new one, and never half of one.
    writeFileSync(`${file}.new`, JSON.stringify(run, null, 2));
    renameSync(`${file}.new`, file);
    runs.set(run.workspaceId, run);
    for (const listener of listeners) listener(run.workspaceId);
  }

  const findByAgent = (agentId: string) => [...runs.values()].find((run) => findStageAgent(run, agentId));

  function change(workspaceId: string, edit: (run: StoredRun) => void): StoredRun {
    const run = structuredClone(runs.get(workspaceId));
    if (!run) throw new Error(`Workspace ${workspaceId} has no run`);
    edit(run);
    save(run);
    return run;
  }

  return {
    all: () => [...runs.values()],
    get: (workspaceId) => runs.get(workspaceId),
    findByAgent,
    add(run) {
      if (runs.has(run.workspaceId)) throw new Error(`Workspace ${run.workspaceId} already has a run`);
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
        if (stageAgent) edit(child ?? stageAgent);
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
