import { needsMapAgent, startableTickets } from "./map-tickets";
import type { Parts, StoredSettings } from "./parts";
import type { StoredAgent, StoredRun } from "./run-store";
import { rowsFor } from "./settings-rows";
import { keepTriedSkills } from "./skills";
import { createAgent, newAgent } from "./start-agents";
import { findRowFaults } from "./start-checks";

const isStarting = (agent: StoredAgent) => !agent.created && !agent.startFaults && !agent.dismissed;

// On Work the map, starts an agent for each ticket as soon as that can start, and a map agent when no ticket is left.
export function workMaps(parts: Parts): void {
  const { server, runs, copies, settings, agents, start } = parts;

  async function goOnWithMap(workspaceId: string): Promise<void> {
    const run = runs.get(workspaceId);
    if (!run || !(run.waitingTickets?.length || needsMapAgent(run))) return;
    const stored = await settings.read();
    // What each new agent works on. The map agent has no ticket.
    const findWork = (current: StoredRun, today: StoredSettings) => {
      if (current.stopped) return [];
      const cap = today.status === "ready" ? today.values.parallelConversations : 1;
      return needsMapAgent(current) ? [undefined] : startableTickets(current, cap, agents);
    };
    if (findWork(run, stored).length === 0) return;
    const rows = rowsFor(stored, "workTheMap");
    const faults = await findRowFaults(server.paseo, stored, "workTheMap");
    // That can take a minute, and the human may have lowered the cap.
    const today = await settings.read();
    // One that a retry has just added can be about to fail for the same reason. Checked before the change, because each
    // change brings the next look at the map, also one that changes nothing.
    if (faults.length > 0 && runs.get(workspaceId)?.agents.some(isStarting)) return;
    const started: StoredAgent[] = [];
    const changed = runs.change(workspaceId, (current) => {
      // Anew, because another agent may have reported or failed meanwhile.
      const work = findWork(current, today);
      // One is enough to show why none can start.
      for (const ticket of faults.length > 0 ? work.slice(0, 1) : work) {
        const agent = newAgent("workTheMap", current.skills ?? keepTriedSkills(copies), ticket);
        if (faults.length > 0) agent.startFaults = faults;
        current.waitingTickets = current.waitingTickets?.filter((waiting) => waiting !== ticket);
        current.agents.push(agent);
        started.push(agent);
      }
    });
    if (!rows || faults.length > 0) return;
    for (const agent of started) createAgent(parts, changed, agent, rows);
  }

  // A ticket can start when another one was reported, when a failed agent goes on, or when the human raises the cap.
  const checkMap = (workspaceId: string) => {
    // Every map is checked again once they do.
    if (!start.hooksWork()) return;
    goOnWithMap(workspaceId).catch((error: unknown) =>
      console.error(`Could not go on with the map of ${workspaceId}:`, error),
    );
  };
  runs.subscribe(checkMap);
  const checkAllMaps = () => runs.all().forEach(({ workspaceId }) => checkMap(workspaceId));
  settings.subscribe(checkAllMaps);
  agents.subscribe((agentId) => {
    const run = runs.findByAgent(agentId);
    if (run) checkMap(run.workspaceId);
  });
  void start.caughtUp.then(checkAllMaps);
}
