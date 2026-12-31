import type { PluginServerContext } from "@getpaseo/plugin/server";
import { agentText } from "./agent-texts";
import { readChat } from "./chat";
import { adoptChildren } from "./child-agents";
import { NOTHING, tellOfItsAgents } from "./its-agents";
import { isUnconfirmed, type Messages } from "./messages";
import { noteStatsOf } from "./note-stats";
import type { PaseoAgents, Seen } from "./paseo-agents";
import {
  type AnyAgent,
  findAgent,
  findAnyAgent,
  findStageAgent,
  isHalted,
  isStageAgent,
  nameOfChild,
  type RunStore,
  type StoredChild,
  type StoredRun,
  withChildren,
} from "./run-store";
import { type Starting, valuesOfUnheard } from "./start-agents";
import {
  beginTurn,
  closeTurn,
  countOn,
  endCountedOn,
  endElapsedTimeOfChild,
  endTurnUnheard,
  hadNoTurn,
  hasEndedTurn,
  hasUnheardTotal,
  isByItself,
  openTurnOf,
  takeOverUnheard,
} from "./turns";

// Paseo calls the plugin's hooks from a moment after the server entry has returned, and says nowhere from when. After a
// restart it also needs a moment to know again what its agents wait for.
const START_MS = 500;

// Paseo continues agents a few at a time, and may wait 30 seconds for one before it goes on to the next.
const PASEO_CONTINUES_MS = 60_000;

// Paseo allows a start of an agent two minutes.
const AGENTS_START_WITHIN_MS = 130_000;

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

// A workspace that is about to be cleared takes its child agents with it.
const isLeaving = ({ childWorkspaces = [] }: StoredRun, agent: AnyAgent) =>
  !isStageAgent(agent) &&
  (agent.cleared || childWorkspaces.some(({ id, clearing }) => clearing && id === agent.workspaceId));

// Stopping looks after the others.
function goesOnAlone(run: StoredRun, agentId: string): boolean {
  const stageAgent = findStageAgent(run, agentId);
  return stageAgent !== undefined && !isHalted(run, stageAgent);
}

interface Others {
  messages: Messages;
  starting: Pick<Starting, "startAnew" | "promptAgain">;
  start: Start;
  // Stops the turns in stopped runs that the plugin has not heard of.
  stopUnheard: () => void;
}

// Stores what Paseo tells no hook about: what happened without the plugin, and which turns a restart cut off. Continues
// the agents that were cut off, unless Paseo does.
export async function catchUp(
  server: PluginServerContext,
  runs: RunStore,
  agents: PaseoAgents,
  { messages, starting, start, stopUnheard }: Others,
): Promise<void> {
  const { paseo } = server;
  const { config } = await paseo.config.get();
  const paseoContinues = config.resumeOnStartup ?? false;

  let isUp = false;

  // The agents that are being continued.
  const goingOn = new Map<string, Promise<void>>();

  // Nobody but the agent that wrote it knows what a child agent was to do.
  async function giveUpChild(child: StoredChild, seen: Seen): Promise<void> {
    runs.changeAnyAgent(child.id, (agent) => {
      endTurnUnheard(agent, seen);
      agent.promptLost = true;
    });
    // It hears first that it was cut off itself.
    await goingOn.get(child.parentId);
    await tellOfItsAgents(runs, agents, messages, child.parentId, { ...NOTHING, unstarted: [nameOfChild(child)] });
    await paseo.agents.ref(child.id).archive();
  }

  // Lets an agent go on whose turn was cut off, or whose first one never began. Where Paseo does that, only one is left
  // to the plugin that doesn't know its first prompt.
  async function goOn(agentId: string, leftToPaseo: boolean): Promise<void> {
    const { hasWork, isPromptUnread, unread } = await readChat(paseo, agentId);
    if (leftToPaseo && !isPromptUnread) return;
    const seen = await agents.look(agentId);
    const run = runs.findByAgent(agentId);
    const agent = findAnyAgent(run, agentId);
    if (!run || !agent || !goesOnAlone(run, agentId) || !isLeftOff(run, agent, seen)) return;
    if (!isPromptUnread) {
      await messages.send(agentId, agentText("messages/after-restart", valuesOfUnheard(unread)), {
        note: (current) => endTurnUnheard(current, seen, { goesOn: true, hasBegun: true }),
      });
    } else if (!isStageAgent(agent)) {
      await giveUpChild(agent, seen);
    } else if (hasWork) {
      runs.changeAgent(agentId, (current) => endTurnUnheard(current, seen, { hasBegun: true }));
      await starting.promptAgain(agentId, unread);
    } else if (isUp) {
      starting.startAnew(run.workspaceId, agentId, unread);
    } else {
      // Until then, an agent that is started lacks the plugin's tools.
      await start.caughtUp;
      await goOn(agentId, leftToPaseo);
    }
  }

  function carryOn(agentId: string, { leftToPaseo = false } = {}): void {
    if (goingOn.has(agentId)) return;
    const going = goOn(agentId, leftToPaseo)
      .catch((error: unknown) => console.error(`Could not continue agent ${agentId}:`, error))
      .finally(() => goingOn.delete(agentId));
    goingOn.set(agentId, going);
  }

  // How the turn ended that Paseo names as the last one. Whether it was stopped, Paseo doesn't say.
  const readEnd = ({ endedTurnId, error }: Seen): NonNullable<AnyAgent["lastTurn"]> =>
    error === undefined
      ? { kind: "completed", ...(isByItself(endedTurnId) && { byItself: true }) }
      : { kind: "failed", message: error };

  function endTurn(agentId: string, seen: Seen): void {
    runs.changeAnyAgent(agentId, (agent) => {
      closeTurn(agent, { hasBegun: true, hasTotal: hasUnheardTotal(agent, seen) });
      agent.endedTurnId = seen.endedTurnId;
      agent.lastTurn = readEnd(seen);
    });
  }

  function noteCreated(agentId: string): void {
    runs.changeAnyAgent(agentId, (agent) => {
      agent.created = true;
      if (isStageAgent(agent)) delete agent.startFaults;
    });
  }

  // Whether its first turn is still to begin. A message on its way begins one too.
  const isToBegin = (agent: AnyAgent, seen: Seen) =>
    agent.created && hadNoTurn(agent) && !seen.endedTurnId && !agent.sending;

  // Whether nobody works on what an agent was at, or was to begin with, although that has not ended.
  const isLeftOff = (run: StoredRun, agent: AnyAgent, seen: Seen) =>
    (agent.inTurn || isToBegin(agent, seen)) && !seen.inTurn && !seen.isGone && !isLeaving(run, agent);

  function compare(run: StoredRun, stored: AnyAgent): void {
    const { id } = stored;
    const seen = agents.get(id);
    if (!stored.created) {
      // A restart of Paseo cut off its start before its first turn. It is started anew.
      if (seen.isGone || (isStageAgent(stored) && seen.isClosed)) return;
      noteCreated(id);
    }
    const agent = { ...stored, created: true };
    if (seen.inTurn) {
      if (agent.inTurn) return;
      runs.changeAnyAgent(id, (current, currentRun) => beginTurn(currentRun, current));
    } else if ((agent.inTurn || isToBegin(agent, seen)) && (seen.isGone || (seen.isClosed && isLeaving(run, agent)))) {
      runs.changeAnyAgent(id, (current) => endTurnUnheard(current, seen));
    } else if (!seen.isGone && agent.endedTurnId !== seen.endedTurnId) {
      endTurn(id, seen);
    } else if (seen.isClosed && isLeftOff(run, agent, seen)) {
      carryOn(id, { leftToPaseo: paseoContinues && agent.inTurn });
    }
  }

  const agentIds = () => runs.all().flatMap((run) => run.agents.flatMap(withChildren).map(({ id }) => id));

  // The hook tells of a first turn that never began without the id that Paseo makes up for it. Before the plugin has caught
  // up, that would look like another turn.
  function noteMadeUpId(agentId: string): void {
    const { turnHasEnded, endedTurnId, lastTurn } = findAnyAgent(runs.findByAgent(agentId), agentId) ?? {};
    if (turnHasEnded === false && endedTurnId === undefined && lastTurn) noteTurnId(agentId);
  }

  // A turn that went by without the plugin, of an agent that it leaves alone.
  function noteEndOfHalted(agentId: string): void {
    const seen = agents.get(agentId);
    const { inTurn, endedTurnId } = seen;
    const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
    if (!agent?.created || agent.inTurn || inTurn || !endedTurnId || agent.endedTurnId === endedTurnId) return;
    runs.changeAnyAgent(agentId, (current) => {
      closeTurn(current, { hasBegun: true, hasTotal: hasUnheardTotal(current, seen) });
      current.unheardTurn = { ...readEnd(seen), turnId: endedTurnId, turnIdBefore: current.endedTurnId };
      current.endedTurnId = endedTurnId;
    });
  }

  // A turn that ended without the plugin and that another one has followed already.
  function noteMissingTotal(agentId: string): void {
    const seen = agents.get(agentId);
    const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
    if (!agent || !seen.inTurn || !seen.endedTurnId || seen.endedTurnId === agent.endedTurnId) return;
    // One that the plugin knew can have brought its total before.
    const isKnown = agent.inTurn && !agent.costLacks;
    if (isKnown || seen.totalAfter === seen.endedTurnId) return;
    runs.changeAnyAgent(agentId, (current) => {
      current.costLacks = "ended turn";
    });
  }

  function compareAll(): void {
    for (const id of agentIds()) {
      if (agents.knows(id)) noteMadeUpId(id);
      noteMissingTotal(id);
      const run = runs.findByAgent(id);
      const agent = findAnyAgent(run, id);
      if (run && agent && agents.knows(id)) {
        if (goesOnAlone(run, id)) compare(run, agent);
        else noteEndOfHalted(id);
      }
      if (agents.get(id).inTurn) countOn(runs, id);
    }
  }

  // Also those that Paseo should have continued: it goes by the setting that it had when it stopped, only logs when it
  // can't continue one, and after a crash can take one for idle that it was just starting. `inTurn` is whether they were
  // in a turn, and otherwise their first one never began.
  async function continueLeftOff({ inTurn }: { inTurn: boolean }): Promise<void> {
    for (const id of agentIds()) {
      const run = runs.findByAgent(id);
      const agent = findAnyAgent(run, id);
      if (!run || !agent || agent.inTurn !== inTurn || !goesOnAlone(run, id) || agent.sending) continue;
      if (isLeftOff(run, agent, agents.get(id)) && isLeftOff(run, agent, await agents.look(id))) carryOn(id);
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
      if (hasLostOne && !inTurn && !current.sending) {
        current.reminded = false;
        // It waited for the command, whoever had begun its last turn.
        delete current.byHuman;
        delete current.lastTurn?.byItself;
      }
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
    // Late news of a turn before the last one.
    if (agent.turns?.some(({ id }) => id !== undefined && id === endedTurnId)) return;
    runs.changeAnyAgent(agentId, (current) => {
      // Paseo makes up an id also for a first turn that never began, and can tell it before the hook.
      current.turnHasEnded = hasEndedTurn(current);
      current.endedTurnId = endedTurnId;
    });
    // Its total could not be told from an older one without the id.
    noteStatsOf(runs, agents, agentId);
  }

  // An older version of the plugin lets a stopped run go on without taking over how such turns ended. What it noted since
  // counts.
  for (const id of agentIds()) {
    const run = runs.findByAgent(id);
    const agent = findAnyAgent(run, id);
    if (!run || !agent?.unheardTurn || !goesOnAlone(run, id)) continue;
    const isOutdated = agent.lastTurn || agent.inTurn || agent.sending;
    runs.changeAnyAgent(id, isOutdated ? (current) => delete current.unheardTurn : takeOverUnheard);
  }
  const cutOffMessages = agentIds().filter((id) => {
    const run = runs.findByAgent(id);
    const agent = findAnyAgent(run, id);
    // A message would bring an archived one back.
    return run && agent && goesOnAlone(run, id) && isUnconfirmed(agent) && !agents.get(id).isGone;
  });
  for (const id of cutOffMessages) void messages.sendAgain(id);
  // One that was archived meanwhile doesn't carry on, whether or not the run does.
  for (const id of agentIds()) {
    const agent = findAnyAgent(runs.findByAgent(id), id);
    if (agent && isUnconfirmed(agent) && agents.get(id).isGone) runs.changeAnyAgent(id, endElapsedTimeOfChild);
  }
  compareAll();
  for (const id of agentIds().filter(agents.knows)) noteCommand(id, { endedWithPaseo: true });
  agents.subscribe((agentId) => {
    noteCommand(agentId);
    if (!agents.get(agentId).inTurn) {
      const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
      // With its id, or the next look would take it for another turn.
      if (!isUp && agent && openTurnOf(agent)) noteEndOfHalted(agentId);
      endCountedOn(runs, agentId);
    }
    if (isUp) noteTurnId(agentId);
  });
  // Once more for what happened after that and before the first hook.
  start.begin(async () => {
    await adoptChildren(paseo, runs, agents);
    // Paseo's hook of a turn's end can have come before its news of the agent.
    await Promise.all(
      agentIds()
        .filter(agents.knows)
        .map((id) => agents.look(id).catch((error: unknown) => console.error(`Could not look at agent ${id}:`, error))),
    );
    isUp = true;
    compareAll();
    stopUnheard();
    const continueThose = (inTurn: boolean) => () => continueLeftOff({ inTurn });
    start.later(PASEO_CONTINUES_MS, "continue what was left off", continueThose(true));
    start.later(AGENTS_START_WITHIN_MS, "look for agents that never began", continueThose(false));
  });
}
