import type { PluginAccount, PluginServerContext } from "@getpaseo/plugin/server";
import type { Start } from "./catch-up";
import { hasBroughtTotal, type PaseoAgents, type Seen } from "./paseo-agents";
import {
  type AnyAgent,
  findAnyAgent,
  findStageAgent,
  isHalted,
  isStageAgent,
  type RunStore,
  type StoredRun,
  withChildren,
} from "./run-store";

// By the ID that Paseo gives the account of a plugin. That the account is marked as a service doesn't tell: so are those of
// Paseo's schedules and of Paseo itself.
export const isPlugin = ({ id }: PluginAccount) => id.startsWith("plugin:");

// Whether somebody caused a turn who is neither a plugin nor an agent nor Paseo itself. Paseo also starts a turn itself
// when messages from different accounts begin it together.
const isBySomebody = (account: PluginAccount, origin: { agentId?: string }) =>
  account.id !== "system" && !isPlugin(account) && origin.agentId === undefined;

function mark(agent: AnyAgent, name: "byHuman" | "heard", applies: boolean): void {
  if (applies) agent[name] = true;
  else delete agent[name];
}

interface Begun {
  // Whether somebody other than an agent or a plugin caused it.
  bySomebody?: boolean;
  // Whether it began for what the human wrote into the turn before.
  goesOn?: boolean;
  isHalted?: boolean;
}

export const openTurnOf = ({ turns }: AnyAgent) => turns?.find(({ endedAt }) => endedAt === undefined);

// Counts the time of a turn from now on.
function startCounting(run: StoredRun, agent: AnyAgent): void {
  // Nobody knows when one ended that is still open.
  const ended = (agent.turns ?? []).filter(({ endedAt }) => endedAt !== undefined);
  agent.turns = [...ended, { beganAt: Date.now() }];
  // A chat after the end of its stage agent doesn't count towards its elapsed time.
  if (!isStageAgent(agent) && findStageAgent(run, agent.id)?.endedAt === undefined) delete agent.endedAt;
}

// Whether the agent is still in the turn is another matter: after a restart, that tells who goes on.
function stopCounting(agent: AnyAgent): void {
  const open = openTurnOf(agent);
  if (open) open.endedAt = Date.now();
}

// Counts the turn on that an agent is in when the plugin starts.
export function countOn(runs: RunStore, agentId: string): void {
  const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
  if (!agent || openTurnOf(agent)) return;
  runs.changeAnyAgent(agentId, (current, run) => {
    // One that the plugin knew before goes on.
    if (!current.inTurn) current.costLacks ??= "running turn";
    startCounting(run, current);
  });
}

// To be called when Paseo says that an agent is in no turn. Ends one that nothing but `countOn` has noted, because the
// plugin may never hear of its end otherwise.
export function endCountedOn(runs: RunStore, agentId: string): void {
  const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
  if (!agent || agent.inTurn || !openTurnOf(agent)) return;
  runs.changeAnyAgent(agentId, (current) => closeTurn(current, { hasBegun: true }));
}

// To be called when the plugin stops, because no hook tells it of the end of a turn from then on.
export function stopCountingAll(runs: RunStore): void {
  for (const { workspaceId, agents } of runs.all()) {
    if (!agents.flatMap(withChildren).some(openTurnOf)) continue;
    try {
      runs.change(workspaceId, (run) => run.agents.flatMap(withChildren).forEach(stopCounting));
    } catch (error) {
      console.error(`Could not store when the turns in the run of ${workspaceId} ended:`, error);
    }
  }
}

// Notes that a turn of this agent of the run has begun.
export function beginTurn(
  run: StoredRun,
  agent: AnyAgent,
  { bySomebody = false, goesOn = false, isHalted = false }: Begun = {},
): void {
  // Paseo continues an agent after a restart without telling that the turn before was cut off.
  if (agent.inTurn) {
    agent.turnHasEnded = true;
    if (agent.costLacks) agent.costLacks = "ended turn";
  }
  agent.costLacks ??= "running turn";
  agent.inTurn = true;
  delete agent.unheardTurn;
  startCounting(run, agent);
  const { humanWrote = [], sending } = agent;
  const direct = humanWrote.filter(({ how }) => how !== "queued");
  // The human's own client also sends their answers from the Run tab. Those are at work, and no talk.
  const isTheirs =
    bySomebody &&
    (direct.length > 0 ||
      // Paseo names the human also for what they wrote before a stop, which is forgotten then.
      (!sending && (!isHalted || humanWrote.length > 0)));
  const begins = isTheirs ? direct[0] : undefined;
  // Paseo waits for a turn that is still starting, and puts such a message into it.
  const joining = direct.filter((message) => message !== begins && message.how === "steer");
  const left = humanWrote.filter((message) => message !== begins && !joining.includes(message));
  if (left.length > 0) agent.humanWrote = left;
  else delete agent.humanWrote;
  // In a stopped run, a turn goes on only for the human.
  mark(agent, "byHuman", isTheirs || goesOn || (isHalted && joining.length > 0));
  mark(agent, "heard", joining.length > 0);
}

// Ends it with the agent's last turn, which can have ended before anyone took it for ended. A later chat doesn't move it.
export function endElapsedTime(agent: AnyAgent): void {
  agent.endedAt ??= agent.turns?.at(-1)?.endedAt ?? Date.now();
}

// To be called when nothing is about to let the agent carry on. A stage agent ends when it has finished or was dismissed.
export function endElapsedTimeOfChild(agent: AnyAgent): void {
  if (!isStageAgent(agent) && !agent.inTurn) endElapsedTime(agent);
}

// An older version that ended its turns stored only the id.
export const hasEndedTurn = ({ turnHasEnded, endedTurnId }: AnyAgent) => turnHasEnded ?? endedTurnId !== undefined;

interface Closing {
  // Whether the agent is about to carry on, so that its elapsed time runs on.
  goesOn?: boolean;
  // Whether the turn is known to have begun although nobody noted that.
  hasBegun?: boolean;
  // Whether the turn is known to have brought a total.
  hasTotal?: boolean;
}

// Notes that an agent's turn has ended, or that its first one will not begin.
export function closeTurn(agent: AnyAgent, { goesOn = false, hasBegun = false, hasTotal = false }: Closing = {}): void {
  // Without the field, a turn that was noted has brought a total, or an earlier version noted it.
  const isUnnoted = hasBegun && !agent.inTurn && !openTurnOf(agent);
  if (hasTotal) delete agent.costLacks;
  else if (agent.costLacks || isUnnoted) agent.costLacks = "ended turn";
  agent.turnHasEnded = agent.inTurn || hasBegun || hasEndedTurn(agent);
  agent.inTurn = false;
  stopCounting(agent);
  if (!goesOn) endElapsedTimeOfChild(agent);
}

// Whether a turn that ended without the plugin brought a total.
export const hasUnheardTotal = ({ endedTurnId: before }: AnyAgent, seen: Seen) =>
  seen.endedTurnId !== before && hasBroughtTotal(seen, seen.endedTurnId, seen.error === undefined);

// Paseo tells nobody of a turn that ends with its workspace or with Paseo itself.
export function endTurnUnheard(agent: AnyAgent, seen: Seen, options?: Closing): void {
  const { endedTurnId } = seen;
  closeTurn(agent, { ...options, hasTotal: hasUnheardTotal(agent, seen) });
  agent.endedTurnId = endedTurnId;
  agent.lastTurn = { kind: "canceled" };
  delete agent.notStopped;
}

export function takeOverUnheard(agent: AnyAgent): void {
  const { unheardTurn } = agent;
  delete agent.unheardTurn;
  if (!unheardTurn) return;
  const { turnId, turnIdBefore: _, ...ended } = unheardTurn;
  // An older version of the plugin keeps it while it notes later turns.
  if (turnId === agent.endedTurnId) agent.lastTurn = ended;
}

// Lets a run that was stopped go on. It never goes on with the agents that it no longer waits for.
export function liftStop(run: StoredRun): void {
  delete run.stopped;
  run.agents
    .filter(({ dismissed }) => !dismissed)
    .flatMap(withChildren)
    .forEach(takeOverUnheard);
}

// How Paseo's ids of the turns begin that Claude starts by itself.
const BY_ITSELF = "autonomous-";
export const isByItself = (turnId: string | null | undefined) => turnId?.startsWith(BY_ITSELF) ?? false;

// Whether none of its turns has begun or ended yet.
export const hadNoTurn = ({ inTurn, lastTurn, endedTurnId }: AnyAgent) =>
  !inTurn && lastTurn === undefined && endedTurnId === undefined;

// Claude begins a turn for what went into the last one right after that.
const GOES_ON_WITHIN_MS = 1_000;

// Paseo closes all agents before it stops the plugin, and takes at most half a minute for both.
const PASEO_STOPS_WITHIN_MS = 30_000;

// A message that the human has just sent can still be about to begin a turn.
const TURN_BEGINS_WITHIN_MS = 5_000;

// Notes when the turns of a run's agents begin and end. `onEnd` is called once the end is stored, and `onCutOff` when an
// agent's first turn ended before its time.
export function noteTurns(
  server: PluginServerContext,
  runs: RunStore,
  agents: PaseoAgents,
  start: Start,
  onEnd: (agentId: string) => void,
  onCutOff: (agentId: string) => void,
): void {
  const endedAt = new Map<string, number>();

  // The run doesn't go on with one that it no longer waits for. Whoever dismissed it moves the run on, once all have
  // stopped.
  function goOn(agentId: string): void {
    if (!findStageAgent(runs.findByAgent(agentId), agentId)?.dismissed) onEnd(agentId);
  }

  server.addHook("agent.turn.before", async ({ agent: { id }, turnId }, { account, origin }) => {
    const isSoon = Date.now() - (endedAt.get(id) ?? 0) < GOES_ON_WITHIN_MS;
    runs.changeAnyAgent(id, (current, run) => {
      const stageAgent = findStageAgent(run, id);
      beginTurn(run, current, {
        bySomebody: isBySomebody(account, origin),
        // A message that just missed the turn before begins one in the human's name. What the plugin tells an agent that the
        // run no longer waits for replaces the turn before where the provider can't take it in.
        goesOn:
          isSoon &&
          current.heard &&
          (isByItself(turnId) || isBySomebody(account, origin) || (stageAgent?.dismissed && isPlugin(account))),
        isHalted: stageAgent !== undefined && isHalted(run, stageAgent),
      });
    });
  });
  server.addHook("agent.turn.after", async ({ agent: { id }, turnId, outcome }) => {
    endedAt.set(id, Date.now());
    let isCutOff = false;
    runs.changeAnyAgent(id, (current) => {
      isCutOff = outcome.kind !== "completed" && !current.lastTurn && !current.endedTurnId;
      // Paseo tells only of the end when a turn never began, and the message for it gets no other.
      if (!turnId && !current.inTurn) {
        const unanswered = current.humanWrote?.find(({ how }) => how !== "queued");
        current.humanWrote = current.humanWrote?.filter((message) => message !== unanswered);
        if (!current.humanWrote?.length) delete current.humanWrote;
      }
      const seen = agents.get(id);
      // Some turns have an id only for Paseo's client, which can have told it before.
      const itsId = turnId ?? (seen.endedTurnId === current.endedTurnId ? undefined : seen.endedTurnId);
      const hasTotal = hasBroughtTotal(seen, itsId, outcome.kind === "completed");
      const open = openTurnOf(current);
      if (open && turnId) open.id = turnId;
      closeTurn(current, { hasBegun: turnId !== null, hasTotal });
      if (turnId) current.endedTurnId = turnId;
      // Paseo's news of this turn can have come first, and tells less of its end.
      delete current.unheardTurn;
      delete current.notStopped;
      current.lastTurn = {
        kind: outcome.kind,
        ...(outcome.kind === "failed" && { message: outcome.error.message, code: outcome.error.code }),
        ...(outcome.kind === "completed" && isByItself(turnId) && { byItself: true }),
      };
    });
    if (isCutOff) onCutOff(id);
    goOn(id);
  });

  const isAtTurn = (agent: AnyAgent) => agent.inTurn || (agent.created && hadNoTurn(agent));

  // An agent that is closed gets no other event of the turn that it was in, or was about to begin.
  async function endClosed(agentId: string, turnId: string | undefined, looksAgain: boolean): Promise<void> {
    const seen = await agents.look(agentId);
    const agent = findAnyAgent(runs.findByAgent(agentId), agentId);
    if (!agent || !isAtTurn(agent) || seen.inTurn || agent.endedTurnId !== turnId) return;
    if (looksAgain) {
      start.later(TURN_BEGINS_WITHIN_MS, `end the turn of agent ${agentId}`, () => endClosed(agentId, turnId, false));
      return;
    }
    runs.changeAnyAgent(agentId, (current) => endTurnUnheard(current, seen));
    goOn(agentId);
  }
  server.addHook("agent.close.after", async ({ agent: { id } }, { origin }) => {
    endCountedOn(runs, id);
    const agent = findAnyAgent(runs.findByAgent(id), id);
    if (agent && openTurnOf(agent)) runs.changeAnyAgent(id, stopCounting);
    if (!agent || !isAtTurn(agent)) return;
    const { endedTurnId } = agent;
    // Another agent has ended it for good.
    if (origin.agentId !== undefined) {
      await endClosed(id, endedTurnId, false);
      return;
    }
    // When Paseo itself stops, the turn is only cut off, and the plugin is gone before the time is up.
    start.later(PASEO_STOPS_WITHIN_MS, `end the turn of agent ${id}`, () => endClosed(id, endedTurnId, true));
  });
}
