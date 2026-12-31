import { markForClearing } from "./child-workspaces";
import { openRound, type RunStore, type StoredAgent, type StoredRun, withChildren } from "./run-store";
import type { Stopping } from "./stop-run";
import { endElapsedTimeOfChild } from "./turns";

// Why the run no longer waits for an agent, as the agent reads it.
const WHY: Record<NonNullable<StoredAgent["dismissed"]>, string> = {
  replaced: "the user replaced you with a fresh agent",
  "set by hand": "the user set the result of this stage by hand",
};

export const noLongerWaits = (why: NonNullable<StoredAgent["dismissed"]>) =>
  `the run no longer waits for you, because ${WHY[why]}. Leave everything as it is and end your turn.`;

interface Dismissal {
  workspaceId: string;
  // Stage agents of that run.
  agentIds: string[];
  why: NonNullable<StoredAgent["dismissed"]>;
  // What else changes about the run in the same step, such as who takes their place.
  edit: (run: StoredRun) => void;
  // How the run goes on, once they have stopped and their workspaces are cleared. Not called in a run that was stopped:
  // continuing that starts the agents that Paseo doesn't have yet, and moves on from those that have reported.
  goOn: () => void;
}

// Takes agents out of their run: closes their question rounds, stops them with their child agents, and clears the
// workspaces of those. Everything they made stays. Then the run goes on, a stopped one with all its other agents too.
// Returns once that is stored, because stopping can take longer than a call may.
export type Dismiss = (dismissal: Dismissal) => void;

export function openDismissing(
  runs: RunStore,
  { stopAgents, whenNotBeingStopped }: Stopping,
  clear: (workspaceId: string) => Promise<void>,
  continueRun: (workspaceId: string) => Promise<unknown>,
): Dismiss {
  return ({ workspaceId, agentIds, why, edit, goOn }) => {
    const wasStopped = runs.get(workspaceId)?.stopped;
    stopAgents(workspaceId, agentIds, (run) => {
      for (const agent of run.agents.filter(({ id }) => agentIds.includes(id))) {
        agent.dismissed = why;
        agent.endedAt ??= Date.now();
        while (openRound(agent)) agent.rounds.pop();
        for (const one of [agent, ...agent.children]) {
          // Nobody hears any more whether the message arrives.
          if (one.sending) endElapsedTimeOfChild(one);
          delete one.sending;
          delete one.ofItsAgents;
        }
      }
      // Once all are dismissed, so that a workspace which only they share counts as used by none.
      for (const id of agentIds) markForClearing(run, id);
      edit(run);
    });
    const carryOn = async () => {
      if (wasStopped) return continueRun(workspaceId);
      // Also those that an earlier call dismissed, because all work in the same folder.
      const all = runs.get(workspaceId)?.agents.flatMap(withChildren) ?? [];
      await Promise.all(all.map(({ id }) => whenNotBeingStopped(id)));
      await clear(workspaceId);
      goOn();
    };
    carryOn().catch((error: unknown) => console.error(`Could not go on with the run of ${workspaceId}:`, error));
  };
}
