import { setTimeout as sleep } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { stopRunRpc } from "../shared/run";
import type { PaseoAgents, Seen } from "./paseo-agents";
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
import { isFinished } from "./states";

// An agent that hangs takes Paseo long to stop, and Paseo refuses the human's message if a hook takes 30 seconds.
const LONGEST_WAIT_MS = 25_000;

// A stage agent works in the workspace of its run.
const isIn = (agent: StoredAgent | StoredChild, runWorkspaceId: string) =>
  isStageAgent(agent) || agent.workspaceId === runWorkspaceId;

// Paseo tells nobody of a turn that ends with its workspace or with Paseo itself.
export function endTurnUnheard(agent: StoredAgent | StoredChild, { endedTurnId }: Seen): void {
  agent.inTurn = false;
  agent.endedTurnId = endedTurnId;
  agent.lastTurn = { kind: "canceled" };
  delete agent.notStopped;
}

// Whether its turn, or the one about to begin, answers the human.
const isAnswering = ({ byHuman, inTurn }: StoredAgent | StoredChild) =>
  byHuman === "next turn" || (byHuman === "last turn" && inTurn);

const isFinishedStageAgent = (agent: StoredAgent | StoredChild) => isStageAgent(agent) && agent.finished;

export interface Stopping {
  whenNotBeingStopped(agentId: string): Promise<void>;
  // How often this run was stopped since the plugin started, counting also a stop of a run that was stopped already. So
  // it tells whether a stop came in meanwhile.
  countStops(workspaceId: string): number;
  // Stops a run whose workspace was archived while the plugin was away.
  stopArchived(workspaceId: string): void;
  // Stops these stage agents with their child agents, and stores in the same step what `edit` does to the run. Returns
  // the ids of all that it stops.
  stopAgents(workspaceId: string, agentIds: string[], edit: (run: StoredRun) => void): string[];
}

// Stops a run or some of its agents, and keeps them stopped: Paseo starts a turn in an agent whose child agent or command has ended, also
// when that was stopped.
export function stopRuns(server: PluginServerContext, runs: RunStore, agents: PaseoAgents): Stopping {
  const beingStopped = new Map<string, Promise<void>>();
  const stops = new Map<string, number>();
  const countStops = (workspaceId: string) => stops.get(workspaceId) ?? 0;

  function answersHuman(agentId: string): boolean {
    const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
    return agent !== undefined && isAnswering(agent);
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
      if (!answersHuman(agentId)) await cancel(agentId);
      return;
    }
    runs.changeAnyAgent(agentId, (agent) => {
      if (!agent.inTurn) return;
      endTurnUnheard(agent, seen);
      delete agent.byHuman;
    });
  }

  // Of an archived agent, Paseo no longer says that it waits for its child agents.
  function isAtWork({ id, created, inTurn, lastTurn }: StoredAgent | StoredChild, children: StoredChild[]): boolean {
    if (!created) return false;
    const seen = agents.get(id);
    if (inTurn || seen.inTurn || !lastTurn || seen.waitsForAgents || seen.waitsForCommands) return true;
    return children.some((child) => child.parentId === id && isAtWork(child, children));
  }

  function stopAgents(
    workspaceId: string,
    agentIds: string[],
    edit: (run: StoredRun) => void,
    { archived = false } = {},
  ): string[] {
    const chosen = (run: StoredRun | undefined) => run?.agents.filter(({ id }) => agentIds.includes(id)) ?? [];
    const atWork = new Set(
      chosen(runs.get(workspaceId)).flatMap((agent) =>
        withChildren(agent)
          .filter((one) => isAtWork(one, agent.children))
          .map(({ id }) => id),
      ),
    );
    // First, so that nothing new starts meanwhile.
    const stopped = runs.change(workspaceId, (current) => {
      edit(current);
      for (const agent of chosen(current).flatMap(withChildren)) {
        // One that has finished would work beside the active stage, in the same worktree. So only its answer to the human
        // counts. Without a last turn, that is to an answer from a question sheet, which begins or has begun a turn.
        const isCutOff = isFinishedStageAgent(agent) ? isAnswering(agent) || !agent.lastTurn : atWork.has(agent.id);
        if (isCutOff) agent.stoppedAtWork = true;
        // A message from before the stop doesn't let a turn go on after it. That the last turn was a reply to the human
        // still counts once the run is continued.
        if (agent.inTurn || agent.byHuman === "next turn") delete agent.byHuman;
        if (archived && agent.inTurn && isIn(agent, workspaceId)) endTurnUnheard(agent, agents.get(agent.id));
      }
    });
    const ids = chosen(stopped)
      .flatMap(withChildren)
      .filter(({ created }) => created)
      .map(({ id }) => id);
    ids.forEach(cancelTurn);
    return ids;
  }

  function stop(workspaceId: string, options?: { archived: boolean }): void {
    const run = runs.get(workspaceId);
    if (!run || isFinished(run)) return;
    stops.set(workspaceId, countStops(workspaceId) + 1);
    if (run.stopped) return;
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

  // After the hook that notes who began the turn.
  server.addHook("agent.turn.before", async ({ agent: { id } }) => {
    const run = runs.findByAgent(id);
    const stageAgent = findStageAgent(run, id);
    if (!run || !stageAgent || !isHalted(run, stageAgent) || answersHuman(id)) return;
    runs.changeAnyAgent(id, (agent) => {
      if (!isFinishedStageAgent(agent)) agent.stoppedAtWork = true;
    });
    cancelTurn(id);
  });

  function catchUpAll(run: StoredRun): void {
    for (const agent of run.agents.filter((one) => isHalted(run, one))) {
      for (const { id, created } of withChildren(agent)) {
        // The start of one can still have been under way when it was dismissed.
        if (created || agent.dismissed) track(id, catchUp(id));
      }
    }
  }
  runs.all().forEach(catchUpAll);

  return {
    stopAgents,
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
