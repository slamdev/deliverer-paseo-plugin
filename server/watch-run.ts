import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RoundView } from "../shared/questions";
import { type RunView, runSubscription, type Summary } from "../shared/run";
import { ROUTES, STAGE_NAMES } from "../shared/stages";
import { handedOn, openRound, reportOf, type RunStore, type StoredAgent, type StoredRun } from "./run-store";
import { findStage } from "./stages";

function toRounds(agent: StoredAgent): { round: RoundView | null; sentRounds: RoundView[] } {
  const rounds = agent.rounds.map(({ id, questions, answers }, index) => ({
    id,
    number: index + 1,
    questions,
    answers,
  }));
  return {
    round: (openRound(agent) && rounds.at(-1)) ?? null,
    sentRounds: rounds.filter((_, index) => agent.rounds[index]?.sent),
  };
}

function toSummary(run: StoredRun): Summary | null {
  const last = ROUTES[run.route].at(-1);
  if (!last || !run.agents.some(({ stage, finished }) => stage === last && finished)) return null;
  const { pr, branch } = reportOf(run, last);
  return {
    pr: pr ?? null,
    branch: branch ?? null,
    briefing: handedOn(run, "briefing"),
    spec: handedOn(run, "spec"),
    tickets: handedOn(run, "tickets").map(({ reference, title }) => ({ reference, title })),
  };
}

function toView(run: StoredRun): RunView {
  return {
    work: run.work,
    stages: ROUTES[run.route].map((stage) => ({
      name: STAGE_NAMES[stage],
      agents: run.agents
        .filter((agent) => agent.stage === stage)
        .map((agent) => ({
          id: agent.id,
          startedWith: findStage(stage).startedWith(run),
          skills: agent.skills,
          created: agent.created,
          error: agent.error ?? null,
          ...toRounds(agent),
        })),
    })),
    summary: toSummary(run),
  };
}

export function handleWatchRun(server: PluginServerContext, runs: RunStore): void {
  server.handle(runSubscription, ({ workspaceId }, { push }) => {
    const send = () => {
      const run = runs.get(workspaceId);
      push({ run: run ? toView(run) : null }).catch((error: unknown) => {
        console.error(`Could not send the run of ${workspaceId}:`, error);
      });
    };
    const stop = runs.subscribe((changed) => {
      if (changed === workspaceId) send();
    });
    send();
    return stop;
  });
}
