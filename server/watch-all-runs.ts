import { isDeepStrictEqual } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { allRunsSubscription, type Standing } from "../shared/run";
import { isFinished, STAGE_NAMES } from "../shared/stages";
import type { PaseoAgents } from "./paseo-agents";
import { findHandedOn, isHalted, openRound, type RunStore, type StoredRun } from "./run-store";
import { promptsOf, stageState } from "./states";

function toStanding(run: StoredRun, seen: PaseoAgents): Standing[] {
  // The stage that began last.
  const stage = run.agents.at(-1)?.stage;
  if (!stage) return [];
  const state = stageState(run, stage, seen);
  // Also of an agent whose stage is over, which the human can still write to.
  const isPrompting = run.agents.some((agent) => !isHalted(run, agent) && promptsOf(agent, seen).length > 0);
  const ending = isFinished(run) && findHandedOn(run, "ending");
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
            : isPrompting
              ? "waiting"
              : "running",
      ...(ending && { ending }),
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
    const send = (event: z.input<typeof allRunsSubscription.event>) =>
      void push(event).catch((error: unknown) => console.error("Could not send where the runs stand:", error));
    const all = [...runs.all().flatMap((run) => toStanding(run, agents)), ...unreadable];
    const last = new Map(all.map((standing) => [standing.workspaceId, standing]));
    // Not all of them again: nothing ever removes a run, so there can be hundreds.
    const sendChange = (run: StoredRun | undefined) => {
      for (const standing of run ? toStanding(run, agents) : []) {
        if (isDeepStrictEqual(standing, last.get(standing.workspaceId))) continue;
        last.set(standing.workspaceId, standing);
        send({ runs: [standing], isChange: true });
      }
    };
    const stops = [
      runs.subscribe((workspaceId) => sendChange(runs.get(workspaceId))),
      // Of an agent outside a run, nothing here depends.
      agents.subscribe((agentId) => sendChange(runs.findByAgent(agentId))),
    ];
    send({ runs: all });
    return () => stops.forEach((stop) => stop());
  });
}
