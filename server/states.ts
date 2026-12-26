import type { AgentState, Reason, StageState } from "../shared/run";
import { ROUTES, type StageId } from "../shared/stages";
import type { PaseoAgents, Seen } from "./paseo-agents";
import { openRound, type StoredAgent, type StoredChild, type StoredRun } from "./run-store";

// Also between the end of that turn and the moment the run has moved on.
const hasFinished = ({ report, inTurn, finished }: StoredAgent) => finished || (report !== undefined && !inTurn);

const isInTurn = ({ inTurn }: Pick<StoredAgent, "inTurn">, seen: Seen) => inTurn || seen.inTurn;

function whyFailed(agent: StoredAgent, seen: Seen): Reason[] {
  if (agent.startFaults) return agent.startFaults;
  if (isInTurn(agent, seen)) return [];
  if (seen.isGone)
    return [
      { title: "This agent was archived", detail: "Unarchive it in its chat, then write to it.", inSettings: false },
    ];
  if (agent.lastTurn?.kind !== "failed") return [];
  return [{ title: "Its last turn failed", detail: agent.lastTurn.message ?? "", inSettings: false }];
}

function waitsForHuman(agent: StoredAgent, seen: Seen): boolean {
  if (openRound(agent)) return true;
  if (isInTurn(agent, seen) || !agent.lastTurn) return false;
  if (agent.lastTurn.kind === "canceled") return true;
  return !seen.waitsForAgents && !seen.waitsForCommands && !needsReminder(agent, seen);
}

// Whether it has stopped as if by a slip. An agent that only replied to the human has not.
export function needsReminder(agent: StoredAgent, seen: Seen): boolean {
  return (
    agent.lastTurn?.kind === "completed" &&
    !isInTurn(agent, seen) &&
    !hasFinished(agent) &&
    !openRound(agent) &&
    !agent.reminded &&
    !agent.byHuman &&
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
  if (hasFinished(agent)) return { state: "finished", failure: [] };
  const seen = agents.get(agent.id);
  const failure = whyFailed(agent, seen);
  if (run.stopped) return { state: "stopped", failure };
  if (failure.length > 0) return { state: "failed", failure };
  const waits = promptsOf(agent, agents).length > 0 || waitsForHuman(agent, seen);
  return { state: waits ? "waiting" : "running", failure };
}

// Whether archiving the workspace of a child agent would stop it in the middle of something.
export const isWorking = (child: StoredChild, seen: Seen) =>
  !seen.isGone && (isInTurn(child, seen) || seen.waitsForAgents || seen.waitsForCommands);

// The same for a child agent. It never reports: it is finished when its last message has gone to its parent. Its stage
// takes nothing from this, because the parent hears how a child ended and deals with it.
export function readChildState(run: StoredRun, child: StoredChild, seen: Seen): AgentState {
  const state = readOwnState(child, seen);
  // One that was at work can have answered the human since, which finishes nothing.
  return run.stopped && (child.stoppedAtWork || state !== "finished") ? "stopped" : state;
}

function readOwnState(child: StoredChild, seen: Seen): AgentState {
  if (seen.prompts.length > 0) return "waiting";
  if (child.cleared && !isInTurn(child, seen)) return "finished";
  if (isInTurn(child, seen) || seen.waitsForAgents || seen.waitsForCommands || !child.lastTurn) return "running";
  if (child.lastTurn.kind === "failed") return "failed";
  // The human stopped it in its chat. Clearing it away ends its turn the same way.
  return child.lastTurn.kind === "canceled" && !seen.isGone ? "waiting" : "finished";
}

// Whether this agent has finished the last stage, and with it the whole run.
export const endsRun = ({ route }: StoredRun, { stage, finished }: StoredAgent) =>
  finished && stage === ROUTES[route].at(-1);

export const isFinished = (run: StoredRun) => run.agents.some((agent) => endsRun(run, agent));

// What needs the human most counts for the whole stage.
const URGENCY: AgentState[] = ["failed", "waiting", "running", "stopped", "finished"];

// `agents` are those of the stage.
export function stageState(run: StoredRun, stage: StageId, agents: { state: AgentState }[]): StageState {
  const state = URGENCY.find((urgent) => agents.some((agent) => agent.state === urgent)) ?? "not started";
  // The end of its agents is not the end of the map.
  const goesOn = stage === "workTheMap" && !run.agents.some(({ report }) => report?.complete);
  if (!goesOn || state !== "finished") return state;
  return run.stopped ? "stopped" : "running";
}
