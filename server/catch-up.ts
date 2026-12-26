import type { PluginServerContext } from "@getpaseo/plugin/server";
import { adoptChildren } from "./child-agents";
import type { Messages } from "./messages";
import type { PaseoAgents, Seen } from "./paseo-agents";
import {
  findAgent,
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
import { endTurnUnheard } from "./stop-run";
import { beginTurn } from "./turns";

type AnyAgent = StoredAgent | StoredChild;

const CARRY_ON =
  "A restart of Paseo cut off your last turn. Carry on where you left off. A command that was cut off has to be started again.";

// Paseo calls the plugin's hooks from a moment after the server entry has returned, and says nowhere from when. After a
// restart it also needs a moment to know again what its agents wait for.
const START_MS = 500;

export interface Start {
  // Whether Paseo calls the plugin's hooks already. An agent that is created before that lacks the plugin's tools.
  hooksWork(): boolean;
  // Resolves once everything that happened without the plugin is stored.
  caughtUp: Promise<void>;
  // To be called when the server entry is about to return.
  begin(catchUp: () => Promise<void>): void;
  // To be called when the plugin stops.
  stop(): void;
}

export function followStart(server: PluginServerContext): Start {
  let hooksWork = false;
  const heard = async () => {
    hooksWork = true;
  };
  server.addHook("agent.open.before", heard);
  server.addHook("agent.turn.before", heard);
  server.addHook("agent.turn.after", heard);
  let finish = () => {};
  const caughtUp = new Promise<void>((resolve) => (finish = resolve));
  let timer: NodeJS.Timeout | undefined;
  return {
    hooksWork: () => hooksWork,
    caughtUp,
    begin(catchUp) {
      timer = setTimeout(() => {
        hooksWork = true;
        catchUp()
          .catch((error: unknown) => console.error("Could not catch up with Paseo:", error))
          .finally(finish);
      }, START_MS);
    },
    stop: () => clearTimeout(timer),
  };
}

// Finds the runs whose workspace was archived while the plugin was away.
export async function noteArchives(
  paseo: PluginServerContext["paseo"],
  runs: RunStore,
  onArchived: (workspaceId: string) => void,
): Promise<void> {
  const look = async ({ workspaceId }: StoredRun) => {
    if (!(await paseo.workspaces.ref(workspaceId).refresh())) onArchived(workspaceId);
  };
  await Promise.all(
    runs
      .all()
      .map((run) =>
        look(run).catch((error: unknown) => console.error(`Could not look at workspace ${run.workspaceId}:`, error)),
      ),
  );
}

// A workspace that is about to be cleared takes its child agents with it.
const isLeaving = ({ childWorkspaces = [] }: StoredRun, agent: AnyAgent) =>
  !isStageAgent(agent) &&
  (agent.cleared || childWorkspaces.some(({ id, clearing }) => clearing && id === agent.workspaceId));

// Stopping looks after the others.
function goesOnAlone(run: StoredRun, agentId: string): boolean {
  const stageAgent = findStageAgent(run, agentId);
  return stageAgent !== undefined && !isHalted(run, stageAgent);
}

// Stores what Paseo tells no hook about: what happened without the plugin, and which turns a restart cut off. Continues
// the agents that were cut off, unless Paseo does.
export async function catchUp(
  server: PluginServerContext,
  runs: RunStore,
  agents: PaseoAgents,
  messages: Messages,
  start: Start,
): Promise<void> {
  const { config } = await server.paseo.config.get();
  const paseoContinues = config.resumeOnStartup ?? false;

  function carryOn(agentId: string, seen: Seen): void {
    messages
      .send(agentId, CARRY_ON, { note: (agent) => endTurnUnheard(agent, seen) })
      .catch((error: unknown) => console.error(`Could not continue agent ${agentId}:`, error));
  }

  // How the turn ended that Paseo names as the last one. Whether it was stopped, Paseo doesn't say.
  function endTurn(agentId: string, { endedTurnId, error }: Seen): void {
    runs.changeAnyAgent(agentId, (agent) => {
      agent.inTurn = false;
      agent.endedTurnId = endedTurnId;
      agent.lastTurn = error === undefined ? { kind: "completed" } : { kind: "failed", message: error };
      if (agent.byHuman === "next turn") agent.byHuman = "last turn";
      if (isStageAgent(agent) && agent.openAnswer) agent.openAnswer = "last turn";
    });
  }

  function noteCreated(agentId: string, seen: Seen): void {
    runs.changeAnyAgent(agentId, (agent) => {
      agent.created = true;
      if (isStageAgent(agent)) delete agent.startFaults;
      // It never got its first prompt.
      else if (seen.isClosed && !seen.endedTurnId) agent.lastTurn = { kind: "canceled" };
    });
  }

  function compare(run: StoredRun, agent: AnyAgent): void {
    const { id } = agent;
    const seen = agents.get(id);
    if (!agent.created) {
      // A restart of Paseo cut off its start before its first turn. It is started anew.
      if (seen.isGone || (isStageAgent(agent) && seen.isClosed)) return;
      noteCreated(id, seen);
    }
    if (seen.inTurn) {
      if (agent.inTurn) return;
      runs.changeAnyAgent(id, (current) => beginTurn(current));
    } else if (agent.inTurn && (seen.isGone || (seen.isClosed && isLeaving(run, agent)))) {
      runs.changeAnyAgent(id, (current) => endTurnUnheard(current, seen));
    } else if (!seen.isGone && agent.endedTurnId !== seen.endedTurnId) {
      endTurn(id, seen);
    } else if (agent.inTurn && seen.isClosed && !paseoContinues) {
      carryOn(id, seen);
    }
  }

  const agentIds = () => runs.all().flatMap((run) => run.agents.flatMap(withChildren).map(({ id }) => id));

  function compareAll(): void {
    for (const id of agentIds()) {
      const run = runs.findByAgent(id);
      const agent = findAnyAgent(run, id);
      if (run && agent && goesOnAlone(run, id) && agents.knows(id)) compare(run, agent);
    }
  }

  // Whether an agent waits for a command that ends with Paseo, about which it then hears nothing.
  function noteCommand(agentId: string): void {
    const { isClosed, waitsForCommands } = agents.get(agentId);
    const agent = findAgent(runs.findByAgent(agentId), agentId);
    if (!agent || Boolean(agent.waitsForCommand) === waitsForCommands) return;
    // Paseo stops, and says that nobody waits for anything.
    if (isClosed && isUp) return;
    runs.changeAgent(agentId, (current) => {
      if (waitsForCommands) current.waitsForCommand = true;
      else delete current.waitsForCommand;
      // So that it gets the reminder, also if it did before.
      if (isClosed && !current.sending) current.reminded = false;
    });
  }

  // Some turns have an id only for Paseo's client, and none in the hook.
  function noteTurnId(agentId: string): void {
    const { inTurn, endedTurnId } = agents.get(agentId);
    const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
    if (!agent?.created || agent.inTurn || inTurn || agent.endedTurnId === endedTurnId) return;
    runs.changeAnyAgent(agentId, (current) => {
      current.endedTurnId = endedTurnId;
    });
  }

  // Paseo had taken all the others before the plugin stopped, and says itself whether a turn is still to come.
  for (const { id, openAnswer, sending } of runs.all().flatMap((run) => run.agents)) {
    if (openAnswer !== "next turn" || sending) continue;
    runs.changeAgent(id, (agent) => {
      agent.openAnswer = "last turn";
    });
  }

  let isUp = false;
  const cutOffMessages = agentIds().filter((id) => {
    const run = runs.findByAgent(id);
    return run && goesOnAlone(run, id) && findAnyAgent(run, id)?.sending;
  });
  for (const id of cutOffMessages) void messages.sendAgain(id);
  compareAll();
  agentIds().filter(agents.knows).forEach(noteCommand);
  agents.subscribe((agentId) => {
    noteCommand(agentId);
    if (isUp) noteTurnId(agentId);
  });
  // Once more for what happened after that and before the first hook.
  start.begin(async () => {
    await adoptChildren(server.paseo, runs, agents);
    compareAll();
    isUp = true;
  });
}
