import { isDeepStrictEqual } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { allRunsSubscription, type Standing } from "../shared/run";
import { STAGE_NAMES } from "../shared/stages";
import type { PaseoAgents } from "./paseo-agents";
import { openRound, type RunStore, type StoredRun } from "./run-store";
import { isFinished, readState, stageState } from "./states";

function toStanding(run: StoredRun, seen: PaseoAgents): Standing[] {
  // The stage that began last.
  const stage = run.agents.at(-1)?.stage;
  if (!stage) return [];
  const agents = run.agents.filter((agent) => agent.stage === stage);
  const state = stageState(
    run,
    stage,
    agents.map((agent) => readState(run, agent, seen)),
  );
  return [
    {
      workspaceId: run.workspaceId,
      stage: STAGE_NAMES[stage],
      // There is a moment between the end of a stage and the beginning of the next.
      state: isFinished(run)
        ? "finished"
        : run.stopped
          ? "stopped"
          : state === "failed" || state === "waiting"
            ? state
            : "running",
      // None is asked while the run is stopped.
      questions: run.stopped
        ? 0
        : run.agents.reduce((sum, agent) => sum + (openRound(agent)?.questions.length ?? 0), 0),
      ...(run.childWorkspaces && { childWorkspaces: run.childWorkspaces.map(({ id }) => id) }),
    },
  ];
}

export function handleWatchAllRuns(server: PluginServerContext, runs: RunStore, agents: PaseoAgents): void {
  const unreadable = [...runs.unreadable.keys()].map((workspaceId): Standing => ({
    workspaceId,
    stage: "Run",
    state: "failed",
    questions: 0,
  }));
  server.handle(allRunsSubscription, (_, { push }) => {
    let last: Standing[] | undefined;
    const send = () => {
      const standings = [...runs.all().flatMap((run) => toStanding(run, agents)), ...unreadable];
      if (isDeepStrictEqual(standings, last)) return;
      last = standings;
      push({ runs: standings }).catch((error: unknown) => console.error("Could not send where the runs stand:", error));
    };
    const stops = [
      runs.subscribe(send),
      // Of an agent outside a run, nothing here depends.
      agents.subscribe((agentId) => runs.findByAgent(agentId) && send()),
    ];
    send();
    return () => stops.forEach((stop) => stop());
  });
}
