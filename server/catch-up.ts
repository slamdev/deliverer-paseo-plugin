import type { PluginServerContext } from "@getpaseo/plugin/server";
import { agentText } from "./agent-texts";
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
import { beginTurn, endTurnUnheard } from "./turns";

type AnyAgent = StoredAgent | StoredChild;

// Paseo calls the plugin's hooks from a moment after the server entry has returned, and says nowhere from when. After a
// restart it also needs a moment to know again what its agents wait for.
const START_MS = 500;

// Paseo continues agents a few at a time, and may wait 30 seconds for one before it goes on to the next.
const PASEO_CONTINUES_MS = 60_000;

export interface Start {
  // Whether Paseo calls the plugin's hooks already. An agent that is created before that lacks the plugin's tools.
  hooksWork(): boolean;
  // Resolves once everything that happened without the plugin is stored.
  caughtUp: Promise<void>;
  // To be called when the server entry is about to return.
  begin(catchUp: () => Promise<void>): void;
  // Calls something that much later, unless the plugin stops before that. `what` names it for the log.
  later(ms: number, what: string, call: () => Promise<void>): void;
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
  const timers = new Set<NodeJS.Timeout>();
  return {
    hooksWork: () => hooksWork,
    caughtUp,
    begin(catchUp) {
      this.later(START_MS, "catch up with Paseo", async () => {
        hooksWork = true;
        await catchUp().finally(finish);
      });
    },
    later(ms, what, call) {
      const timer = setTimeout(() => {
        timers.delete(timer);
        call().catch((error: unknown) => console.error(`Could not ${what}:`, error));
      }, ms);
      timers.add(timer);
    },
    stop: () => timers.forEach((timer) => clearTimeout(timer)),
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

// Whether its first prompt has not reached its provider. What stops it before that loses the prompt. Paseo notes that of a
// stage agent also when its provider never took it.
export const isWithoutPrompt = (agent: AnyAgent, { isGone, hasSession, wasWrittenTo }: Seen) =>
  !isGone && !(hasSession && (wasWrittenTo || !isStageAgent(agent)));

// Whether a restart or a crash of Paseo came before that.
export const lostItsPrompt = (agent: AnyAgent, seen: Seen) => seen.isClosed && isWithoutPrompt(agent, seen);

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
      .send(agentId, agentText("messages/after-restart"), { note: (agent) => endTurnUnheard(agent, seen) })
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

  // Whether an agent's turn was cut off and nobody has continued it.
  function isLeftOff(run: StoredRun, agent: AnyAgent): boolean {
    const seen = agents.get(agent.id);
    return agent.inTurn && !seen.inTurn && seen.isClosed && !seen.isGone && !isLeaving(run, agent);
  }

  function compare(run: StoredRun, agent: AnyAgent): void {
    const { id } = agent;
    const seen = agents.get(id);
    if (agent.created && lostItsPrompt(agent, seen)) {
      // A stage agent is started anew. Nobody but its parent knows what a child agent was to do.
      if (!isStageAgent(agent) && !agent.lastTurn) runs.changeAnyAgent(id, (current) => endTurnUnheard(current, seen));
      return;
    }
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
    } else if (isLeftOff(run, agent) && !paseoContinues) {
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

  // Paseo goes by the setting that it had when it stopped, and only logs when it can't continue an agent.
  async function continueLeftOff(): Promise<void> {
    for (const id of agentIds()) {
      const run = runs.findByAgent(id);
      const agent = findAnyAgent(run, id);
      if (!run || !agent || !goesOnAlone(run, id) || agent.sending || !isLeftOff(run, agent)) continue;
      const seen = await agents.look(id);
      const current = findAnyAgent(runs.findByAgent(id), id);
      if (current && goesOnAlone(run, id) && !current.sending && isLeftOff(run, current)) carryOn(id, seen);
    }
  }

  // What an agent waits for. `endedWithPaseo` is whether its command is over because Paseo stopped, of which it hears
  // nothing.
  function noteCommand(agentId: string, { endedWithPaseo = false } = {}): void {
    const { inTurn, runsCommand, watchesPr } = agents.get(agentId);
    const agent = findAgent(runs.findByAgent(agentId), agentId);
    if (!agent) return;
    // While Paseo stops, it says first that nobody waits for anything. When a command ends, a turn begins at once.
    const isOver = inTurn || endedWithPaseo;
    const waitsForCommand = runsCommand || (Boolean(agent.waitsForCommand) && !isOver);
    if (Boolean(agent.waitsForCommand) === waitsForCommand && Boolean(agent.watchesPr) === watchesPr) return;
    runs.changeAgent(agentId, (current) => {
      // So that it gets the reminder, also if it did before.
      const hasLostOne = endedWithPaseo && current.waitsForCommand && !waitsForCommand;
      if (hasLostOne && !inTurn && !current.sending) current.reminded = false;
      if (waitsForCommand) current.waitsForCommand = true;
      else delete current.waitsForCommand;
      if (watchesPr) current.watchesPr = true;
      else delete current.watchesPr;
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
  for (const id of agentIds().filter(agents.knows)) noteCommand(id, { endedWithPaseo: true });
  agents.subscribe((agentId) => {
    noteCommand(agentId);
    if (isUp) noteTurnId(agentId);
  });
  // Once more for what happened after that and before the first hook.
  start.begin(async () => {
    await adoptChildren(server.paseo, runs, agents);
    // Paseo's hook of a turn's end can have come before its news of the agent.
    await Promise.all(
      agentIds()
        .filter(agents.knows)
        .map((id) => agents.look(id).catch((error: unknown) => console.error(`Could not look at agent ${id}:`, error))),
    );
    compareAll();
    isUp = true;
    if (paseoContinues) start.later(PASEO_CONTINUES_MS, "continue what Paseo left off", continueLeftOff);
  });
}
