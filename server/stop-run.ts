import { setTimeout as sleep } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { stopRunRpc } from "../shared/run";
import type { PaseoAgents } from "./paseo-agents";
import type { RunStore, StoredAgent, StoredChild } from "./run-store";
import { isFinished } from "./states";

// An agent that hangs takes Paseo long to stop, and Paseo refuses the human's message if a hook takes 30 seconds.
const LONGEST_WAIT_MS = 25_000;

// A stage agent works in the workspace of its run.
const isIn = (agent: StoredAgent | StoredChild, runWorkspaceId: string) =>
  !("parentId" in agent) || agent.workspaceId === runWorkspaceId;

// Paseo tells nobody of a turn that ends with its workspace or with Paseo itself.
export function endTurnUnheard(agent: StoredAgent | StoredChild): void {
  agent.inTurn = false;
  agent.lastTurn = { kind: "canceled" };
  delete agent.notStopped;
}

const withChildren = (agent: StoredAgent) => [agent, ...agent.children];

// Stops a run, and keeps its agents stopped: Paseo starts a turn in an agent whose child agent or command has ended, also
// when that was stopped. The result waits until an agent is not being stopped.
export function stopRuns(
  server: PluginServerContext,
  runs: RunStore,
  agents: PaseoAgents,
): (agentId: string) => Promise<void> {
  const beingStopped = new Map<string, Promise<void>>();

  // Whether its turn, or the one about to begin, answers the human.
  function isAnswering(agentId: string): boolean {
    const known = runs.findByAgent(agentId)?.agents.flatMap(withChildren);
    const agent = known?.find(({ id }) => id === agentId);
    return agent?.byHuman === "next turn" || (agent?.byHuman === "last turn" && agent.inTurn);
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
    const { inTurn } = await agents.look(agentId);
    if (inTurn) {
      if (!isAnswering(agentId)) await cancel(agentId);
      return;
    }
    runs.changeAnyAgent(agentId, (agent) => {
      if (!agent.inTurn) return;
      endTurnUnheard(agent);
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

  function stop(workspaceId: string, { archived = false } = {}): void {
    const run = runs.get(workspaceId);
    if (!run || run.stopped || isFinished(run)) return;
    const atWork = new Set(
      run.agents.flatMap((agent) =>
        withChildren(agent)
          .filter((one) => isAtWork(one, agent.children))
          .map(({ id }) => id),
      ),
    );
    // First, so that nothing new starts meanwhile.
    const stopped = runs.change(workspaceId, (current) => {
      current.stopped = true;
      for (const agent of current.agents.flatMap(withChildren)) {
        // A message from before the stop doesn't let a turn go on after it.
        delete agent.byHuman;
        if (atWork.has(agent.id)) agent.stoppedAtWork = true;
        if (archived && agent.inTurn && isIn(agent, workspaceId)) endTurnUnheard(agent);
      }
    });
    for (const { id, created } of stopped.agents.flatMap(withChildren)) if (created) cancelTurn(id);
  }

  server.addHook("workspace.archive.after", async ({ workspace }) => stop(workspace.id, { archived: true }));

  server.handle(stopRunRpc, ({ workspaceId }) => {
    stop(workspaceId);
    return {};
  });

  // After the hook that notes who began the turn.
  server.addHook("agent.turn.before", async ({ agent: { id } }) => {
    const run = runs.findByAgent(id);
    if (!run?.stopped || isAnswering(id)) return;
    runs.changeAnyAgent(id, (agent) => {
      agent.stoppedAtWork = true;
    });
    cancelTurn(id);
  });

  for (const { stopped, agents: stageAgents } of runs.all()) {
    if (!stopped) continue;
    for (const { id, created } of stageAgents.flatMap(withChildren)) if (created) track(id, catchUp(id));
  }

  return async (agentId) => {
    const givesUp = Date.now() + LONGEST_WAIT_MS;
    while (beingStopped.has(agentId) && Date.now() < givesUp) {
      await Promise.race([beingStopped.get(agentId), sleep(givesUp - Date.now())]);
    }
  };
}
