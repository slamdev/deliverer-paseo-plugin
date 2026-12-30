import type { PluginServerContext } from "@getpaseo/plugin/server";
import { endingSchema, type Settable } from "../shared/run";
import { RESULT_FIELDS, type ResultField, setResultRpc, uncommittedFilesRpc } from "../shared/set-result";
import { isFinished, type StageId } from "../shared/stages";
import { whyNotContinued } from "./child-workspaces";
import type { Dismiss } from "./dismiss";
import { uncommittedFiles } from "./git";
import type { PaseoAgents } from "./paseo-agents";
import { accept, lookAtWorktree } from "./report-tool";
import {
  isMapComplete,
  nameOf,
  nameOfChild,
  type Report,
  type RunStore,
  type StoredAgent,
  type StoredRun,
  type StoredTicket,
} from "./run-store";
import { newAgent } from "./start-agents";
import { keepTriedSkills, type SkillCopies } from "./skills";
import { findStage } from "./stages";
import { readChildState, readState, seenWithChildren } from "./states";

const refuse = (refused: string) => ({ refused });

// The agents that setting the whole stage stops: also those that have reported and are still in that turn.
const unfinishedIn = (run: StoredRun, stage: StageId) =>
  run.agents.filter((agent) => agent.stage === stage && !agent.finished && !agent.dismissed);

// The stage whose result the run waits for. None between a report and the start of the next stage.
function openStage(run: StoredRun): StageId | null {
  const last = run.agents.at(-1);
  if (!last || isFinished(run)) return null;
  if (last.stage === "workTheMap" || (last.finished && last.report?.map !== undefined)) {
    return isMapComplete(run) ? null : "workTheMap";
  }
  return last.report ? null : last.stage;
}

function namesOfWorking(run: StoredRun, agent: StoredAgent, agents: PaseoAgents): string[] {
  const isWorking = (state: string) => state === "running" || state === "waiting";
  return [
    ...(isWorking(readState(run, agent, agents).state) ? [nameOf(agent)] : []),
    ...agent.children
      .filter((child) => isWorking(readChildState(run, agent, child, seenWithChildren(agents, child, agent.children))))
      .map(nameOfChild),
  ];
}

export function toSettable(run: StoredRun, agents: PaseoAgents): Settable | null {
  const stage = openStage(run);
  if (!stage) return null;
  const unfinished = unfinishedIn(run, stage);
  const working = (some: StoredAgent[]) => some.flatMap((agent) => namesOfWorking(run, agent, agents));
  const waiting = stage === "workTheMap" ? (run.waitingTickets ?? []) : [];
  return {
    stage,
    working: working(unfinished),
    tickets: [
      ...unfinished.flatMap((agent) =>
        agent.ticket && !agent.report ? [{ ticket: agent.ticket, agents: [agent] }] : [],
      ),
      ...waiting.map((ticket) => ({ ticket, agents: [] })),
    ].map(({ ticket: { reference, title }, agents }) => ({ reference, title, working: working(agents) })),
  };
}

// One in each line, or `null` if a line is something else.
function readTickets(lines: string[]): Report["tickets"] | null {
  const tickets = lines.flatMap((line) => {
    // The colon as in the lists that agents get.
    const [, reference, title] = /^(\S+?):?\s+(.+)$/.exec(line) ?? [];
    return reference && title ? [{ reference, title }] : [];
  });
  return tickets.length === lines.length ? tickets : null;
}

// What an agent would have reported, or why this is no result.
function toReport(field: ResultField, typed: string): Report | string {
  if (field === "complete") return { complete: true };
  if (field === "ticket") return { outcome: "closed" };
  if (field === "merged") return { merged: true };
  const { data: ending } = endingSchema.safeParse(field);
  if (ending) return { ending };
  if (typed === "") return "Enter the result first.";
  if (field !== "tickets") return { [field]: typed };
  const lines = typed.split("\n").flatMap((line) => line.trim() || []);
  const tickets = readTickets(lines);
  return tickets ? { tickets } : "Every line needs the reference of a ticket, then a space and its title.";
}

interface Others {
  copies: SkillCopies;
  dismiss: Dismiss;
  moveOn: (agentId: string) => void;
}

export function handleSetResult(
  server: PluginServerContext,
  runs: RunStore,
  { copies, dismiss, moveOn }: Others,
): void {
  const directoryOf = async (workspaceId: string) =>
    (await server.paseo.workspaces.ref(workspaceId).refresh())?.workspaceDirectory;

  server.handle(uncommittedFilesRpc, async ({ workspaceId }) => {
    const directory = await directoryOf(workspaceId);
    return directory ? uncommittedFiles(directory) : { files: [], failure: null };
  });

  server.handle(setResultRpc, async ({ workspaceId, stage, field, value }) => {
    const typed = value.trim();
    const offered: readonly ResultField[] = RESULT_FIELDS[stage];
    if (!offered.includes(field)) return refuse("This stage has no such result.");
    const report = toReport(field, typed);
    if (typeof report === "string") return refuse(report);
    const directory = await directoryOf(workspaceId);
    if (!directory) return refuse("This workspace is archived.");
    // A ticket on the map is known by its reference and not checked again.
    const { references } = findStage({ stage }).report;
    const worktree = await lookAtWorktree(directory, runs.get(workspaceId), references(report));
    // The run is continued with it.
    const inTheWay = runs.get(workspaceId)?.stopped ? await whyNotContinued(server.paseo, runs, workspaceId) : null;
    if (inTheWay !== null) return refuse(inTheWay);

    // From here on nothing waits, so nothing else changes the run in between.
    const run = runs.get(workspaceId);
    if (!run || openStage(run) !== stage) return refuse("The run has moved on meanwhile. Nothing was set.");
    const { branch, runBranch, isRunBranch, fault } = worktree;
    if (branch === null || !isRunBranch) {
      const other = runBranch ? `, but the run's branch is ${runBranch}. Switch it back` : ". Switch to a branch";
      return refuse(`This worktree is on ${branch ?? "no branch"}${other}, then try again.`);
    }
    if (fault) return refuse(fault);

    let affected = unfinishedIn(run, stage);
    const open = affected.filter(({ report: own }) => !own);
    let reporting = open.at(-1);
    let ticket: StoredTicket | undefined;
    if (field === "complete") {
      reporting = open.find((agent) => !agent.ticket);
    } else if (field === "ticket") {
      reporting = open.find((agent) => agent.ticket?.reference === typed);
      affected = reporting ? [reporting] : [];
      ticket = run.waitingTickets?.find(({ reference }) => reference === typed);
      if (!reporting && !ticket) return refuse("This ticket is not open any more. Nothing was set.");
    }
    // Nobody works on it yet, so Paseo has no agent for it and never will, and there is no time to measure.
    const { startedAt: _, ...unstarted } = newAgent(stage, run.skills ?? keepTriedSkills(copies), ticket);
    const stand = reporting ?? { ...unstarted, dismissed: "set by hand" as const };
    dismiss({
      workspaceId,
      agentIds: affected.map(({ id }) => id),
      why: "set by hand",
      edit(current) {
        if (!reporting) current.agents.push(stand);
        const agent = current.agents.find(({ id }) => id === stand.id);
        if (!agent) return;
        delete agent.startFaults;
        agent.setByHand = true;
        accept(current, agent, report, branch, worktree);
        if (field === "complete") current.waitingTickets = [];
      },
      goOn: () => moveOn(stand.id),
    });
    return { refused: null };
  });
}
