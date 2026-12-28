import { countQuestions } from "../shared/questions";
import type { AgentView, Ending, StageState, StageView } from "../shared/run";

interface Shown {
  words: string;
  icon: string;
  color: "statusDanger" | "statusWarning" | "statusSuccess" | "foregroundMuted";
  needsHuman: boolean;
}

export const STATES: Record<StageState, Shown> = {
  failed: { words: "failed", icon: "CircleAlert", color: "statusDanger", needsHuman: true },
  waiting: { words: "waits for you", icon: "MessageCircleQuestion", color: "statusWarning", needsHuman: true },
  running: { words: "running", icon: "LoaderCircle", color: "statusSuccess", needsHuman: false },
  stopped: { words: "stopped", icon: "CircleStop", color: "foregroundMuted", needsHuman: false },
  finished: { words: "finished", icon: "CircleCheck", color: "statusSuccess", needsHuman: false },
  "not started": { words: "not started", icon: "Circle", color: "foregroundMuted", needsHuman: false },
};

// How a finished run looks, by its ending.
type EndLook = Pick<Shown, "icon" | "color"> & { tone: "success" | "muted" | "warning" };

const SUCCESS: EndLook = { tone: "success", icon: STATES.finished.icon, color: "statusSuccess" };
const MUTED: EndLook = { tone: "muted", icon: "CircleMinus", color: "foregroundMuted" };

const ENDINGS: Record<Ending, EndLook> = {
  shipped: SUCCESS,
  reverted: MUTED,
  closed: MUTED,
  unverified: { tone: "warning", icon: "TriangleAlert", color: "statusWarning" },
};

// Without a forge, a run has no ending and is a success.
export const lookOfEnd = (ending: Ending | null | undefined) => (ending ? ENDINGS[ending] : SUCCESS);

// What the outline says of an agent.
export function describeAgent(agent: AgentView): string {
  if (agent.setByHand) return SET_BY_HAND;
  const words = describe(agent.state, [agent]);
  if (!agent.replaced) return words;
  // It answers the human all the same.
  return agent.state === "running" ? `replaced · ${words}` : "replaced";
}

export const describeStage = ({ state, agents, setByHand }: StageView) =>
  setByHand ? SET_BY_HAND : describe(state, agents);

const SET_BY_HAND = "set by hand";

// The state of a stage with all its agents, or of one agent, with the number of open questions.
export function describe(state: StageState, agents: AgentView[]): string {
  const { words } = STATES[state];
  const open = agents.reduce((sum, { round }) => sum + (round?.questions.length ?? 0), 0);
  if (open === 0) return words;
  const questions = countQuestions(open);
  return state === "waiting" ? questions : `${words} · ${questions}`;
}
