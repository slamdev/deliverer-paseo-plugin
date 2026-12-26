import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RoundView } from "../shared/questions";
import { type RunView, runSubscription } from "../shared/run";
import { ROUTES, STAGE_NAMES } from "../shared/stages";
import { openRound, type RunStore, type StoredAgent, type StoredRun } from "./run-store";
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
