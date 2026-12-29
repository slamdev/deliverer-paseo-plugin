import { type AgentState, agentStates, type Reason, type StageState } from "../shared/run";
import { isFinished, type StageId } from "../shared/stages";
import type { PaseoAgents, Seen } from "./paseo-agents";
import {
  hasMail,
  isHalted,
  isLeftOut,
  isMapComplete,
  openRound,
  type StoredAgent,
  type StoredChild,
  type StoredRun,
} from "./run-store";

// Whether it has reported and that turn has ended, before the run has moved on. Without a last turn it is about to begin
// one, for example because a restart cut that turn off. A result that the human set waits for no turn: its agent may
// never have started, or not let itself be stopped.
export const isOver = ({ report, inTurn, lastTurn, finished, dismissed }: StoredAgent) =>
  report !== undefined && !finished && (dismissed !== undefined || (!inTurn && lastTurn !== undefined));

const hasFinished = (agent: StoredAgent) => agent.finished || isOver(agent);

const isInTurn = ({ inTurn }: Pick<StoredAgent, "inTurn">, seen: Seen) => inTurn || seen.inTurn;

export const hitUsageLimit = ({ lastTurn }: StoredAgent | StoredChild) => lastTurn?.code === "rate_limit";

// Whether it has stopped at a usage limit and not gone on since. A message on its way begins its next turn.
export const isAtUsageLimit = (agent: StoredAgent | StoredChild, seen: Seen) =>
  hitUsageLimit(agent) && !agent.sending && !isInTurn(agent, seen) && !seen.isGone;

// The child agents of a stage agent that are stopped at a usage limit, as long as the run needs them.
export const childrenAtUsageLimit = (
  { report, dismissed, children }: StoredAgent,
  agents: Pick<PaseoAgents, "get">,
): StoredChild[] =>
  report || dismissed ? [] : children.filter((child) => isAtUsageLimit(child, agents.get(child.id)));

// What the human reads.
const HELD = "Paseo could not open this agent for its last message, and hands that on with the next one.";

function whyFailed(agent: StoredAgent, seen: Seen): Reason[] {
  if (agent.startFaults) return agent.startFaults;
  if (isInTurn(agent, seen)) return [];
  // One that is still being started is not known to Paseo yet.
  if (agent.created && seen.isGone)
    return [
      { title: "This agent was archived", detail: "Unarchive it in its chat, then write to it.", inSettings: false },
    ];
  if (agent.lastTurn?.kind !== "failed") return [];
  const { code, message = "" } = agent.lastTurn;
  return [{ title: "Its last turn failed", detail: code === "held" ? HELD : message, inSettings: false }];
}

// Whether an answer to the human failed that it owes beside its stage.
const owesFailed = ({ openAnswer, lastTurn }: StoredAgent, seen: Seen) =>
  openAnswer === true && lastTurn?.kind === "failed" && !seen.isGone;

function waitsForHuman(agent: StoredAgent, seen: Seen): boolean {
  if (openRound(agent)) return true;
  if (isInTurn(agent, seen) || !agent.lastTurn) return false;
  if (agent.lastTurn.kind === "canceled") return true;
  return !seen.waitsForAgents && !seen.waitsForCommands && !needsReminder(agent, seen);
}

// Whether it waits for a child agent whose last turn ended at a usage limit, because that one is continued without it, or
// for one that itself waits so. A failure or a cancelled turn of its own comes first. Counts until the next turn has
// ended, because Paseo can say a moment late that it waits for that.
const waitsForLimited = (
  { id, lastTurn }: StoredAgent | StoredChild,
  children: StoredChild[],
  agents: Pick<PaseoAgents, "get">,
): boolean =>
  lastTurn?.kind === "completed" &&
  children.some(
    (child) =>
      child.parentId === id &&
      !agents.get(child.id).isGone &&
      (hitUsageLimit(child) || waitsForLimited(child, children, agents)),
  );

// Whether it waits for a child agent that works, at any depth. Paseo doesn't count one whose turn a restart cut off until
// that goes on.
const waitsForWorking = (agentId: string, children: StoredChild[], agents: Pick<PaseoAgents, "get">): boolean =>
  agents.get(agentId).waitsForAgents ||
  children
    .filter(({ parentId, created }) => parentId === agentId && created)
    .some(({ id, inTurn, lastTurn }) => {
      const seen = agents.get(id);
      return !seen.isGone && !seen.inTurn && (inTurn || !lastTurn || waitsForWorking(id, children, agents));
    });

// What Paseo says about an agent, with the child agents that it will wait for again.
export const seenWithChildren = (
  agents: Pick<PaseoAgents, "get">,
  agent: StoredAgent | StoredChild,
  children: StoredChild[],
): Seen => ({
  ...agents.get(agent.id),
  waitsForAgents: waitsForWorking(agent.id, children, agents) || waitsForLimited(agent, children, agents),
});

// Whether it has stopped as if by a slip. An agent that only replied to the human has not.
export function needsReminder(agent: StoredAgent, seen: Seen): boolean {
  return (
    agent.lastTurn?.kind === "completed" &&
    // The human can have stopped that one.
    !agent.lastTurn.byItself &&
    !isInTurn(agent, seen) &&
    !hasFinished(agent) &&
    !agent.dismissed &&
    !openRound(agent) &&
    !agent.reminded &&
    !agent.byHuman &&
    !hasMail(agent) &&
    !seen.isGone &&
    seen.prompts.length === 0 &&
    !seen.waitsForAgents
  );
}

// The open permission prompts that keep this agent from going on: its own and those of its child agents.
export const promptsOf = (agent: StoredAgent, agents: Pick<PaseoAgents, "get">): string[] =>
  [agent, ...agent.children].flatMap(({ id }) => agents.get(id).prompts);

// Worked out each time and never stored. The first one that fits applies.
export function readState(
  run: StoredRun,
  agent: StoredAgent,
  agents: Pick<PaseoAgents, "get">,
): { state: AgentState; failure: Reason[] } {
  const seen = seenWithChildren(agents, agent, agent.children);
  const isDone = agent.dismissed !== undefined || isFinished(run) || !owesFailed(agent, seen);
  if (hasFinished(agent) && isDone) return { state: "finished", failure: [] };
  // The human can still talk to it.
  if (agent.dismissed) return { state: isInTurn(agent, seen) ? "running" : "stopped", failure: [] };
  const failure = whyFailed(agent, seen);
  if (run.stopped) return { state: "stopped", failure };
  if (failure.length > 0) return { state: "failed", failure };
  const waits = promptsOf(agent, agents).length > 0 || waitsForHuman(agent, seen);
  return { state: waits ? "waiting" : "running", failure };
}

// Whether archiving the workspace of a child agent would stop it in the middle of something.
export const isWorking = (child: StoredChild, seen: Seen) =>
  !seen.isGone && (isInTurn(child, seen) || seen.waitsForAgents || seen.waitsForCommands);

// Whether a stop would cut something off. Of an archived agent, Paseo no longer says that it waits for its child agents.
export function isAtWork(
  agent: StoredAgent | StoredChild,
  children: StoredChild[],
  agents: Pick<PaseoAgents, "get">,
): boolean {
  const { id, created, inTurn, lastTurn } = agent;
  if (!created) return false;
  const seen = agents.get(id);
  if (inTurn || seen.inTurn || !lastTurn || seen.waitsForAgents || seen.waitsForCommands) return true;
  if (waitsForLimited(agent, children, agents)) return true;
  return children.some((child) => child.parentId === id && isAtWork(child, children, agents));
}

// The same for a child agent. It never reports: it is finished when its last message has gone to its parent. Its stage
// takes nothing from this, because the parent hears how a child ended and deals with it.
export function readChildState(run: StoredRun, stageAgent: StoredAgent, child: StoredChild, seen: Seen): AgentState {
  const state = readOwnState(child, seen);
  // One that was at work can have answered the human since, which finishes nothing.
  return isHalted(run, stageAgent) && (child.stoppedAtWork || state !== "finished") ? "stopped" : state;
}

export function readOwnState(child: StoredChild, seen: Seen): AgentState {
  if (seen.prompts.length > 0) return "waiting";
  if (child.cleared && !isInTurn(child, seen)) return "finished";
  // Also while it waits, so that the run shows every agent that has to be continued.
  if (isAtUsageLimit(child, seen)) return "failed";
  if (isInTurn(child, seen) || seen.waitsForAgents || seen.waitsForCommands || !child.lastTurn) return "running";
  // Its work is still to do, although the plugin has archived it.
  if (child.lastTurn.kind === "failed" || (child.promptLost && seen.isGone)) return "failed";
  // Paseo doesn't say whether the human, its parent or the clearing of its workspace cancelled it. The human need not deal
  // with it, because its parent hears of it.
  return child.lastTurn.kind === "canceled" && !seen.isGone ? "stopped" : "finished";
}

export function stageState(run: StoredRun, stage: StageId, agents: Pick<PaseoAgents, "get">): StageState {
  const states = run.agents
    .filter((agent) => agent.stage === stage && !isLeftOut(agent))
    .map((agent) => readState(run, agent, agents).state);
  // What needs the human most counts for the whole stage.
  const state = agentStates.find((urgent) => states.includes(urgent)) ?? "not started";
  // The end of its agents is not the end of the map.
  const goesOn = stage === "workTheMap" && !isMapComplete(run);
  if (!goesOn || state !== "finished") return state;
  return run.stopped ? "stopped" : "running";
}
