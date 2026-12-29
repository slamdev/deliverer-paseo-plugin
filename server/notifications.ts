import type { PluginServerContext } from "@getpaseo/plugin/server";
import { countQuestions } from "../shared/questions";
import { nameOfEnd, type NotificationData } from "../shared/run";
import { endsRun } from "../shared/stages";
import type { PaseoAgents } from "./paseo-agents";
import {
  findAgent,
  findStageAgent,
  isHalted,
  nameOf,
  openRound,
  type RunStore,
  type StoredAgent,
  type StoredRun,
  withChildren,
} from "./run-store";
import { childrenAtUsageLimit, hitUsageLimit, isAtUsageLimit, promptsOf, readState } from "./states";

// When a background command ends, Paseo says that the agent waits for nothing, and begins its next turn within the same
// millisecond.
const HOLD_MS = 200;

// Paseo allows a plugin one more notification every six seconds once it has sent ten at once, and drops the others.
const RETRY_MS = 6_000;

// Another plugin can move an agent to an account with room. ZeroSub tries that up to four times, and waits 15, 30 and 60
// seconds in between.
const LIMIT_MS = 120_000;

// Paseo cuts the text of a notification after 500 characters and its title after 160. The reason comes after the work,
// and what the agent needs after its name.
const FIRST_LENGTH = 100;

const shorten = (text: string) => (text.length > FIRST_LENGTH ? `${text.slice(0, FIRST_LENGTH - 1).trimEnd()}…` : text);

// Something that an agent calls the human for.
interface Call {
  key: string;
  title: string;
  why?: string;
  // Whether it isn't made yet, because its usage limit has not lasted for two minutes, or because the stage agent has
  // failed itself.
  waits?: boolean;
}

// `lasting` holds the ids of the agents that have been stopped at a usage limit for a while, the longest first.
function callsOf(run: StoredRun, agent: StoredAgent, agents: PaseoAgents, lasting: string[]): Call[] {
  const name = shorten(nameOf(agent));
  const calls: Call[] = [];
  const round = openRound(agent);
  if (round) calls.push({ key: round.id, title: `${name} · ${countQuestions(round.questions.length)}` });
  for (const key of promptsOf(agent, agents)) calls.push({ key, title: `${name} needs a permission` });
  const { state, failure } = readState(run, agent, agents);
  if (state === "failed") {
    const why = failure.map(({ title, detail }) => (detail ? `${title}: ${detail}` : title)).join("\n");
    // Also while a message on its way is about to end the stop.
    const waits = hitUsageLimit(agent) && !agents.get(agent.id).isGone && !lasting.includes(agent.id);
    calls.push({ key: "failed", title: `${name} failed`, why, waits });
  }
  if (state === "waiting" && calls.length === 0) calls.push({ key: "reply", title: `${name} needs your reply` });
  const limited = childrenAtUsageLimit(agent, agents);
  if (limited.length > 0) {
    const first = lasting.flatMap((id) => limited.find((child) => child.id === id) ?? [])[0];
    const title = `${name}: an agent hit a usage limit`;
    // Once told it stays so while the stage agent has failed, because the child agent was stopped all the time.
    calls.push({ key: "usage limit", title, why: first?.lastTurn?.message, waits: !first || state === "failed" });
  }
  if (endsRun(agent)) calls.push({ key: "finished", title: nameOfEnd(agent.report?.ending) });
  return calls;
}

// Paseo itself raises nothing for the hidden agents of a run. Returns what stops it.
export function notifyHuman(server: PluginServerContext, runs: RunStore, agents: PaseoAgents): () => void {
  // The agents that are looked at again soon.
  const held = new Map<string, NodeJS.Timeout>();
  // The agents and child agents that are stopped at a usage limit, in the order in which the plugin learned of it.
  const limits = new Map<string, { timer: NodeJS.Timeout; hasLasted: boolean }>();

  function find(agentId: string) {
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    // What they were told before a stop still applies after it, and calls them once.
    // The end of the run is news on their other devices also when they set its last result by hand.
    if (!run || !agent || (isHalted(run, agent) && !endsRun(agent))) return undefined;
    const lasting = [...limits].filter(([, { hasLasted }]) => hasLasted).map(([id]) => id);
    const calls = callsOf(run, agent, agents, lasting);
    const { told = [] } = agent;
    return { run, agent, calls, told, due: calls.filter(({ key, waits }) => !waits && !told.includes(key)) };
  }

  // Returns whether it reached Paseo.
  async function send({ workspaceId, work }: StoredRun, { title, why }: Call): Promise<boolean> {
    const firstLine = shorten(work.split("\n")[0] ?? "");
    const data: NotificationData = { workspaceId };
    const { status } = await server.notifications.send({
      title,
      body: why ? `${firstLine}\n${why}` : firstLine,
      // Where Paseo goes when the client part isn't there to open the Run tab.
      open: { type: "workspace", workspaceId },
      data,
    });
    return status !== "rate_limited";
  }

  async function tell(agentId: string): Promise<void> {
    if (find(agentId)?.agent.created) await agents.look(agentId);
    const workspaceId = find(agentId)?.run.workspaceId;
    if (workspaceId === undefined) return;
    // Paseo archives a workspace's agents first and may need seconds for the rest, such as its terminals. The run is
    // stopped only after that.
    const workspace = await server.paseo.workspaces.ref(workspaceId).refresh();
    // The human can still undo it.
    if (workspace?.archivingAt) hold(agentId, HOLD_MS);
    if (!workspace || workspace.archivingAt) return;
    const found = find(agentId);
    if (!found || found.due.length === 0) return;
    // Before sending, so that a reload in between doesn't send it again.
    runs.changeAgent(agentId, (agent) => {
      agent.told = [...found.told, ...found.due.map(({ key }) => key)];
    });
    for (const call of found.due) {
      if (await send(found.run, call)) continue;
      hold(agentId, RETRY_MS);
      runs.changeAgent(agentId, (agent) => {
        agent.told = agent.told?.filter((key) => key !== call.key);
      });
    }
  }

  function hold(agentId: string, ms: number): void {
    if (held.has(agentId)) return;
    const look = () => {
      held.delete(agentId);
      tell(agentId).catch((error: unknown) => console.error(`Could not notify of agent ${agentId}:`, error));
    };
    held.set(agentId, setTimeout(look, ms));
  }

  // Each failure at a usage limit gets its own time, so what ends one ends its timer.
  function followLimit(stageAgentId: string, agentId: string, isStopped: boolean): void {
    const known = limits.get(agentId);
    if (isStopped === (known !== undefined)) return;
    clearTimeout(known?.timer);
    limits.delete(agentId);
    if (!isStopped) return;
    const onLasted = () => {
      limit.hasLasted = true;
      try {
        check(stageAgentId);
      } catch (error) {
        console.error(`Could not look what agent ${stageAgentId} calls for:`, error);
      }
    };
    const limit = { timer: setTimeout(onLasted, LIMIT_MS), hasLasted: false };
    limits.set(agentId, limit);
  }

  function check(agentId: string): void {
    const found = find(agentId);
    const agent = findAgent(runs.findByAgent(agentId), agentId);
    for (const one of agent ? withChildren(agent) : []) {
      followLimit(agentId, one.id, found !== undefined && isAtUsageLimit(one, agents.get(one.id)));
    }
    if (!found) return;
    const { calls, told, due } = found;
    const current = told.filter((key) => calls.some((call) => call.key === key));
    // At once, so that the same need a moment later counts as a new one.
    if (current.length < told.length) {
      runs.changeAgent(agentId, (agent) => {
        agent.told = current;
      });
    }
    if (due.length > 0) hold(agentId, HOLD_MS);
  }

  const checkRun = (run: StoredRun | undefined) => run?.agents.forEach(({ id }) => check(id));
  const stops = [
    runs.subscribe((workspaceId) => checkRun(runs.get(workspaceId))),
    // What a child agent needs, its stage agent calls for.
    agents.subscribe((agentId) => {
      const stageAgent = findStageAgent(runs.findByAgent(agentId), agentId);
      if (stageAgent) check(stageAgent.id);
    }),
  ];
  // Also what came up while the plugin was not running.
  runs.all().forEach(checkRun);
  return () => {
    stops.forEach((stop) => stop());
    held.forEach((timer) => clearTimeout(timer));
    limits.forEach(({ timer }) => clearTimeout(timer));
  };
}
