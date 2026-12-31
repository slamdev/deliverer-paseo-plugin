import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RoundView } from "../shared/questions";
import {
  type AgentView,
  type ChildView,
  type Leftovers,
  type RunView,
  runSubscription,
  type Summary,
} from "../shared/run";
import { isFinished, STAGE_IDS, type StageId, STAGE_NAMES } from "../shared/stages";
import type { PaseoAgents } from "./paseo-agents";
import { canBeReplaced } from "./retry-run";
import type { ReviewSwitch } from "./review-switch";
import {
  asOf,
  findHandedOn,
  handedOn,
  isHalted,
  isLeftOut,
  nameOf,
  nameOfChild,
  openRound,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  type StoredRun,
  withChildren,
} from "./run-store";
import { toSettable } from "./set-result";
import { findStage } from "./stages";
import { findCode } from "./stages/pr-or-branch";
import { answersKnownTo } from "./stages/retry";
import { statsOfAgent, statsOfChild, statsOfRun, statsOfStage } from "./stats";
import { childrenAtUsageLimit, readChildState, readState, seenWithChildren, stageState } from "./states";
import { openTurnOf } from "./turns";
import { watchUnreadableRun } from "./unreadable-run";

function toRounds({ stopped }: StoredRun, agent: StoredAgent): { round: RoundView | null; sentRounds: RoundView[] } {
  const rounds = agent.rounds.map(({ id, questions, answers }, index) => ({
    id,
    number: index + 1,
    questions,
    answers,
  }));
  return {
    round: (!stopped && openRound(agent) && rounds.at(-1)) || null,
    sentRounds: rounds.filter((_, index) => agent.rounds[index]?.sent),
  };
}

function toSummary(run: StoredRun): Summary | null {
  if (!isFinished(run)) return null;
  const { pr, branch } = findCode(run) ?? {};
  if (run.root === undefined) throw new Error("No agent of this run has reported where its paths start");
  return {
    root: run.root,
    ending: findHandedOn(run, "ending") ?? null,
    pr: pr ?? null,
    branch: branch ?? null,
    briefing: findHandedOn(run, "briefing") ?? null,
    map: findHandedOn(run, "map") ?? null,
    spec: handedOn(run, "spec"),
    tickets: handedOn(run, "tickets").map(({ reference, title }) => ({ reference, title })),
  };
}

function toChildren(run: StoredRun, agent: StoredAgent, seen: PaseoAgents, now: number): ChildView[] {
  const limited = isHalted(run, agent) ? [] : childrenAtUsageLimit(agent, seen);
  const startedBy = (parentId: string, depth: number): ChildView[] =>
    agent.children
      // The others are about to start, or never did.
      .filter((child) => child.parentId === parentId && child.created)
      .flatMap((child) => [
        {
          id: child.id,
          name: nameOfChild(child),
          stats: statsOfChild(child, agent.children, now),
          state: readChildState(run, agent, child, seenWithChildren(seen, child, agent.children)),
          depth,
          ...(limited.includes(child) && { atUsageLimit: true }),
        },
        ...startedBy(child.id, depth + 1),
      ]);
  return startedBy(agent.id, 1);
}

function toLeftovers({ childWorkspaces = [] }: StoredRun): Leftovers | null {
  const workspaces = childWorkspaces.flatMap(({ directory, kept }) =>
    kept === undefined ? [] : [{ directory, why: kept }],
  );
  const branches = [...new Set(childWorkspaces.flatMap(({ unmerged = [] }) => unmerged))];
  return workspaces.length + branches.length > 0 ? { workspaces, branches } : null;
}

function namesOfNotStopped({ agents }: StoredRun, seen: PaseoAgents): string[] {
  // Paseo ends only an agent's own turn, and leaves the subagents that its provider runs in the background at work.
  const goesOn = ({ id, notStopped }: StoredAgent | StoredChild) => notStopped || seen.get(id).runsSubagents;
  return agents.flatMap((agent) => [
    ...(goesOn(agent) ? [nameOf(agent)] : []),
    ...agent.children.filter(goesOn).map(nameOfChild),
  ]);
}

const toRetry = (run: StoredRun, agent: StoredAgent): AgentView["retry"] => ({
  questions: openRound(agent)?.questions.length ?? 0,
  answers: answersKnownTo(run, agent).length,
  references: findStage(agent)
    .inputs(run, agent)
    .map(({ id, label, value }) => ({ id, label, value })),
});

const endsStage = (agent: StoredAgent, stage: StageId) =>
  agent.stage === stage && agent.setByHand && (stage !== "workTheMap" || agent.report?.complete === true);

function isShown(run: StoredRun, stage: StageId, reviewIsOn: boolean): boolean {
  // Refine decides whether there is a map to work.
  if (stage === "workTheMap") return findHandedOn(run, "map") !== undefined;
  if (stage === "rollout" && findHandedOn(run, "ending") === "closed") return false;
  // Without a forge there is nothing to merge. That is known once a stage has handed on a branch.
  if (stage === "merge" || stage === "rollout") return findCode(run)?.branch === undefined;
  if (stage !== "review") return true;
  const has = (started: StageId) => run.agents.some((agent) => agent.stage === started);
  // Whether a reviewer is on counts until the run moves on from Settle, to one of these two.
  return has("review") || (reviewIsOn && !has("pr"));
}

function toView(run: StoredRun, seen: PaseoAgents, reviewIsOn: boolean, now: number): RunView {
  const leftovers = toLeftovers(run);
  const settable = toSettable(run, seen);
  const shown = STAGE_IDS.filter((stage) => isShown(run, stage, reviewIsOn));
  return {
    work: run.work,
    ...statsOfRun(run, now),
    stages: shown.map((stage) => {
      const agents = run.agents
        .filter((agent) => agent.stage === stage)
        // One that never started has left no chat.
        .filter((agent) => !isLeftOut(agent) || agent.created)
        .map((agent) => ({
          id: agent.id,
          name: nameOf(agent),
          stats: statsOfAgent(agent, now),
          ...(agent.ticket && { ticketType: agent.ticket.type }),
          ...(agent.dismissed === "replaced" && { replaced: true }),
          ...(canBeReplaced(agent) && { retry: toRetry(run, agent) }),
          ...readState(run, agent, seen),
          ...(!isHalted(run, agent) && seen.get(agent.id).prompts.length > 0 && { needsPermission: true }),
          startedWith: findStage(agent).startedWith(asOf(run, agent), agent),
          skills: agent.skills,
          created: agent.created,
          ...(agent.dismissed && { dismissed: true }),
          ...(agent.setByHand && { setByHand: true }),
          ...toRounds(run, agent),
          children: toChildren(run, agent, seen, now),
        }));
      return {
        name: STAGE_NAMES[stage],
        state: stageState(run, stage, seen),
        stats: statsOfStage(
          run.agents.filter((agent) => agent.stage === stage),
          now,
        ),
        agents,
        ...(run.agents.some((agent) => endsStage(agent, stage)) && { setByHand: true }),
        ...(stage === "workTheMap" && { waitingTickets: run.waitingTickets ?? [] }),
      };
    }),
    ...(leftovers && { leftovers }),
    ...(run.stopped && { stopped: { notStopped: namesOfNotStopped(run, seen) } }),
    ...(run.agents.some((agent) => childrenAtUsageLimit(agent, seen).length > 0) && { childAtUsageLimit: true }),
    ...(settable && { settable }),
    summary: toSummary(run),
  };
}

// The times are told in whole minutes.
const SEND_AGAIN_MS = 60_000;

// Whether its times go on without any news of it.
const timesMoveOn = (run: StoredRun) =>
  !isFinished(run) ||
  // A turn that the plugin found under way at its start can be noted by its times alone.
  run.agents.flatMap(withChildren).some((agent) => agent.inTurn || openTurnOf(agent));

export function handleWatchRun(
  server: PluginServerContext,
  runs: RunStore,
  agents: PaseoAgents,
  review: ReviewSwitch,
  clear: (workspaceId: string) => Promise<void>,
): void {
  server.handle(runSubscription, ({ workspaceId }, { push }) => {
    const why = runs.unreadable.get(workspaceId);
    if (why) {
      return watchUnreadableRun(server.paseo, agents, workspaceId, why, (unreadable) => {
        push({ run: null, unreadable }).catch((error: unknown) => {
          console.error(`Could not send the run of ${workspaceId}:`, error);
        });
      });
    }
    const send = () => {
      const run = runs.get(workspaceId);
      push({ run: run ? toView(run, agents, review.isOn(), Date.now()) : null }).catch((error: unknown) => {
        console.error(`Could not send the run of ${workspaceId}:`, error);
      });
    };
    const stops = [
      runs.subscribe((changed) => {
        if (changed === workspaceId) send();
      }),
      agents.subscribe((agentId) => {
        if (runs.findByAgent(agentId)?.workspaceId === workspaceId) send();
      }),
      review.subscribe(send),
    ];
    send();
    let timer: NodeJS.Timeout;
    const sendLater = () => {
      timer = setTimeout(() => {
        const current = runs.get(workspaceId);
        if (current && timesMoveOn(current)) send();
        sendLater();
      }, SEND_AGAIN_MS).unref();
    };
    sendLater();
    // No stage of a finished run ends any more, after which the notes would be looked at again.
    const run = runs.get(workspaceId);
    if (run && isFinished(run) && toLeftovers(run)) void clear(workspaceId);
    return () => {
      clearTimeout(timer);
      stops.forEach((stop) => stop());
    };
  });
}
