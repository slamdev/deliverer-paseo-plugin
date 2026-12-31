import { endsRun } from "../shared/stages";
import { markForClearing } from "./child-workspaces";
import { queueTickets } from "./map-tickets";
import type { Parts } from "./parts";
import { findAgent, withChildren } from "./run-store";
import { isReviewOn, rowsFor } from "./settings-rows";
import { keepTriedSkills } from "./skills";
import { stageAfter } from "./stages";
import { createAgent, newAgent, type Starting } from "./start-agents";
import { findRowFaults } from "./start-checks";
import { isOver } from "./states";
import { countUnheardTurns, endElapsedTime } from "./turns";

export interface Moving extends Starting {
  // To be called after a report, because the end of a turn that was cancelled during the call comes before the report.
  moveOn(agentId: string): void;
}

// Starts the next stage once an agent has reported and that turn has ended. Returns what looks whether that is so.
export function moveRunsOn(parts: Parts): Moving["moveOn"] {
  const { server, runs, copies, settings, clear, start } = parts;

  async function moveOn(agentId: string): Promise<void> {
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    if (!run || !agent || !isOver(agent)) return;
    const stored = await settings.read();
    const stage = stageAfter(agent, isReviewOn(stored));
    // The report counts, and what follows from it waits until the run is continued.
    if (stage && run.stopped) {
      runs.changeAgent(agentId, (current) => {
        if (isOver(current)) endElapsedTime(current);
      });
      return;
    }
    const rows = stage ? rowsFor(stored, stage) : null;
    const faults = stage ? await findRowFaults(server.paseo, stored, stage) : [];
    const next = stage && newAgent(stage, run.skills ?? keepTriedSkills(copies));
    if (next && faults.length > 0) next.startFaults = faults;
    let started = false;
    const changed = runs.change(run.workspaceId, (current) => {
      const ended = findAgent(current, agentId);
      if (!ended || !isOver(ended)) return;
      endElapsedTime(ended);
      if (stage && current.stopped) return;
      ended.finished = true;
      // The report was all that the run needed of a turn that a stop cut off.
      if (!ended.openAnswer) for (const one of withChildren(ended)) delete one.stoppedAtWork;
      markForClearing(current, agentId);
      queueTickets(current, ended);
      if (next) current.agents.push(next);
      // The human's stop came too late.
      if (endsRun(ended)) {
        delete current.stopped;
        countUnheardTurns(current);
      }
      started = true;
    });
    if (started) void clear(run.workspaceId);
    if (started && next && rows && faults.length === 0) createAgent(parts, changed, next, rows);
  }

  const check = (agentId: string) => {
    moveOn(agentId).catch((error: unknown) => console.error(`Could not move on after agent ${agentId}:`, error));
  };
  const agents = () => runs.all().flatMap((run) => run.agents);
  // Whoever dismisses another one from now on moves the run on, once all have stopped.
  const dismissedBefore = new Set(agents().flatMap(({ id, dismissed }) => (dismissed ? [id] : [])));
  void start.caughtUp.then(() => {
    for (const { id, dismissed } of agents()) if (!dismissed || dismissedBefore.has(id)) check(id);
  });
  return check;
}
