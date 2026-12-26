import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RoundView } from "../shared/questions";
import { type RunView, runSubscription } from "../shared/run";
import { ROUTES, STAGE_NAMES } from "../shared/stages";
import { openRound, type RunStore, type StoredAgent, type StoredRun } from "./run-store";
import { findStage } from "./stages";

function toRound(agent: StoredAgent): RoundView | null {
  const round = openRound(agent);
  if (!round) return null;
  const { id, questions, answers } = round;
  return { id, number: agent.rounds.length, questions, answers };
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
          created: agent.created,
          error: agent.error ?? null,
          round: toRound(agent),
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
