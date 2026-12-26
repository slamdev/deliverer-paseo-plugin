import type { AgentState, Reason, StageState } from "../shared/run";
import { ROUTES, type StageId } from "../shared/stages";
import type { Seen } from "./paseo-agents";
import { openRound, type StoredAgent, type StoredRun } from "./run-store";

// Also between the end of that turn and the moment the run has moved on.
const hasFinished = ({ report, inTurn, finished }: StoredAgent) => finished || (report !== undefined && !inTurn);

const isInTurn = ({ inTurn }: StoredAgent, seen: Seen) => inTurn || seen.inTurn;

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
  if (openRound(agent) || seen.prompts.length > 0) return true;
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

// Worked out each time and never stored. The first one that fits applies.
export function readState(agent: StoredAgent, seen: Seen): { state: AgentState; failure: Reason[] } {
  if (hasFinished(agent)) return { state: "finished", failure: [] };
  const failure = whyFailed(agent, seen);
  if (failure.length > 0) return { state: "failed", failure };
  return { state: waitsForHuman(agent, seen) ? "waiting" : "running", failure };
}

// Whether this agent has finished the last stage, and with it the whole run.
export const endsRun = ({ route }: StoredRun, { stage, finished }: StoredAgent) =>
  finished && stage === ROUTES[route].at(-1);

// What needs the human most counts for the whole stage.
const URGENCY: AgentState[] = ["failed", "waiting", "running", "finished"];

export function stageState(stage: StageId, agents: { state: AgentState }[]): StageState {
  const state = URGENCY.find((urgent) => agents.some((agent) => agent.state === urgent)) ?? "not started";
  // The end of its ticket agents is not the end of the map.
  return stage === "workTheMap" && state === "finished" ? "running" : state;
}
