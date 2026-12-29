import { setTimeout as sleep } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { stopRunRpc } from "../shared/run";
import { isFinished } from "../shared/stages";
import type { PaseoAgents } from "./paseo-agents";
import {
  findAnyAgent,
  findStageAgent,
  isHalted,
  isStageAgent,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  type StoredRun,
  withChildren,
} from "./run-store";
import { isAtWork } from "./states";
import { endTurnUnheard } from "./turns";

// An agent that hangs takes Paseo long to stop, and Paseo refuses the human's message if a hook takes 30 seconds.
const LONGEST_WAIT_MS = 25_000;

// A stage agent works in the workspace of its run.
const isIn = (agent: StoredAgent | StoredChild, runWorkspaceId: string) =>
  isStageAgent(agent) || agent.workspaceId === runWorkspaceId;

export interface Stopping {
  whenNotBeingStopped(agentId: string): Promise<void>;
  // How often this run was stopped since the plugin started, counting also a stop of a run that was stopped already. So
  // it tells whether a stop came in meanwhile.
  countStops(workspaceId: string): number;
  // Stops a run whose workspace was archived while the plugin was away.
  stopArchived(workspaceId: string): void;
  // Stops these stage agents with their child agents, and stores in the same step what `edit` does to the run.
  stopAgents(workspaceId: string, agentIds: string[], edit: (run: StoredRun) => void): void;
  // Stops the turn of an agent in a stopped run, unless it answers the human.
  stopUnlessAnswering(agentId: string): void;
  // Does so for every agent, also where the plugin has not heard of the turn.
  stopUnheard(): void;
}

// Stops a run or some of its agents, and keeps them stopped: Paseo starts a turn in an agent whose child agent or command has ended, also
// when that was stopped.
export function stopRuns(server: PluginServerContext, runs: RunStore, agents: PaseoAgents): Stopping {
  const beingStopped = new Map<string, Promise<void>>();
  const stops = new Map<string, number>();
  const countStops = (workspaceId: string) => stops.get(workspaceId) ?? 0;

  // Whether its turn answers the human. While something they wrote is on its way, no turn is stopped, because it could be
  // the one that this goes into, and Paseo would lose the message or hold it back.
  function isAnswering(agentId: string): boolean {
    const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
    return agent?.humanWrote !== undefined || (agent?.byHuman === true && agent.inTurn);
  }

  // Leaves an agent alone that is in no turn.
  async function cancel(agentId: string): Promise<void> {
    try {
      await server.paseo.agents.ref(agentId).cancel();
    } catch (error) {
      console.error(`Could not stop agent ${agentId}:`, error);
      const { inTurn } = await agents.look(agentId);
      runs.changeAnyAgent(agentId, (agent) => {
        if (inTurn && agent.inTurn) agent.notStopped = true;
      });
    }
  }

  function track(agentId: string, stopping: Promise<void>): void {
    const stopped: Promise<void> = stopping
      .catch((error: unknown) => console.error(`Could not look at agent ${agentId}:`, error))
      .finally(() => {
        if (beingStopped.get(agentId) === stopped) beingStopped.delete(agentId);
      });
    beingStopped.set(agentId, stopped);
  }

  const cancelTurn = (agentId: string) => track(agentId, cancel(agentId));

  // Without the plugin, a turn can have begun that nobody cancelled, and a restart of Paseo can have ended one.
  async function catchUp(agentId: string): Promise<void> {
    const seen = await agents.look(agentId);
    if (seen.inTurn) {
      if (!isAnswering(agentId)) await cancel(agentId);
      return;
    }
    if (!findAnyAgent(runs.findByAgent(agentId), agentId)?.inTurn) return;
    runs.changeAnyAgent(agentId, (agent) => {
      // A restart cut off the reply, so it goes on once the run is continued.
      const isCutOff =
        isStageAgent(agent) && agent.report && agent.openAnswer && agent.endedTurnId === seen.endedTurnId;
      if (isCutOff) agent.stoppedAtWork = true;
      endTurnUnheard(agent, seen);
      delete agent.byHuman;
    });
  }

  // Of the agents that were archived with the run's workspace.
  function endTurnsIn(run: StoredRun): void {
    for (const agent of run.agents.flatMap(withChildren)) {
      if (!agent.inTurn || !isIn(agent, run.workspaceId)) continue;
      endTurnUnheard(agent, agents.get(agent.id));
      agent.stoppedAtWork = true;
    }
  }

  function stopAgents(
    workspaceId: string,
    agentIds: string[],
    edit: (run: StoredRun) => void,
    { archived = false } = {},
  ): void {
    const chosen = (run: StoredRun | undefined) => run?.agents.filter(({ id }) => agentIds.includes(id)) ?? [];
    const atWork = new Set(
      chosen(runs.get(workspaceId)).flatMap((agent) =>
        withChildren(agent)
          .filter((one) => isAtWork(one, agent.children, agents))
          .map(({ id }) => id),
      ),
    );
    // First, so that nothing new starts meanwhile.
    const stopped = runs.change(workspaceId, (current) => {
      edit(current);
      for (const agent of chosen(current).flatMap(withChildren)) {
        // A message from before the stop doesn't let a turn go on after it. That the last turn was a reply to the human
        // still counts once the run is continued.
        if (agent.inTurn) delete agent.byHuman;
        delete agent.humanWrote;
        delete agent.heard;
        if (atWork.has(agent.id)) agent.stoppedAtWork = true;
      }
      if (archived) endTurnsIn(current);
    });
    for (const { id, created } of chosen(stopped).flatMap(withChildren)) if (created) cancelTurn(id);
  }

  function stop(workspaceId: string, options?: { archived: boolean }): void {
    const run = runs.get(workspaceId);
    if (!run || isFinished(run)) return;
    stops.set(workspaceId, countStops(workspaceId) + 1);
    if (run.stopped) {
      // One can have been answering the human.
      if (options?.archived) runs.change(workspaceId, endTurnsIn);
      return;
    }
    const all = run.agents.map(({ id }) => id);
    const edit = (current: StoredRun) => {
      current.stopped = true;
    };
    stopAgents(workspaceId, all, edit, options);
  }

  server.addHook("workspace.archive.after", async ({ workspace }) => stop(workspace.id, { archived: true }));

  server.handle(stopRunRpc, ({ workspaceId }) => {
    stop(workspaceId);
    return {};
  });

  function stopUnlessAnswering(agentId: string): void {
    const run = runs.findByAgent(agentId);
    const stageAgent = findStageAgent(run, agentId);
    if (!run || !stageAgent || !isHalted(run, stageAgent) || isAnswering(agentId)) return;
    if (!findAnyAgent(run, agentId)?.inTurn) return;
    runs.changeAnyAgent(agentId, (agent) => {
      agent.stoppedAtWork = true;
    });
    cancelTurn(agentId);
  }

  // After the hook that notes who began the turn.
  server.addHook("agent.turn.before", async ({ agent: { id } }) => stopUnlessAnswering(id));

  function catchUpAll(run: StoredRun): void {
    for (const agent of run.agents.filter((one) => isHalted(run, one))) {
      for (const { id, created } of withChildren(agent)) {
        // The start of one can still have been under way when it was dismissed.
        if (created || agent.dismissed) track(id, catchUp(id));
      }
    }
  }
  const stopUnheard = () => runs.all().forEach(catchUpAll);
  stopUnheard();

  return {
    stopAgents,
    stopUnlessAnswering,
    stopUnheard,
    countStops,
    async whenNotBeingStopped(agentId) {
      const givesUp = Date.now() + LONGEST_WAIT_MS;
      while (beingStopped.has(agentId) && Date.now() < givesUp) {
        await Promise.race([beingStopped.get(agentId), sleep(givesUp - Date.now())]);
      }
    },
    stopArchived(workspaceId) {
      const run = runs.get(workspaceId);
      if (!run || run.stopped || isFinished(run)) return;
      stop(workspaceId, { archived: true });
      catchUpAll(runs.get(workspaceId) ?? run);
    },
  };
}
