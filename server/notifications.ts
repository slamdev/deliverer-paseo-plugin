import type { PluginServerContext } from "@getpaseo/plugin/server";
import { countQuestions } from "../shared/questions";
import type { NotificationData } from "../shared/run";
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
} from "./run-store";
import { endsRun, promptsOf, readState } from "./states";

// When a background command ends, Paseo says that the agent waits for nothing, and begins its next turn within the same
// millisecond.
const HOLD_MS = 200;

// Paseo allows a plugin one more notification every six seconds once it has sent ten at once, and drops the others.
const RETRY_MS = 6_000;

// Something that an agent calls the human for.
interface Call {
  key: string;
  title: string;
  why?: string;
}

function callsOf(run: StoredRun, agent: StoredAgent, agents: PaseoAgents): Call[] {
  const name = nameOf(agent);
  const calls: Call[] = [];
  const round = openRound(agent);
  if (round) calls.push({ key: round.id, title: `${name} · ${countQuestions(round.questions.length)}` });
  for (const key of promptsOf(agent, agents)) calls.push({ key, title: `${name} needs a permission` });
  const { state, failure } = readState(run, agent, agents);
  if (state === "failed") {
    const why = failure.map(({ title, detail }) => (detail ? `${title}: ${detail}` : title)).join("\n");
    calls.push({ key: "failed", title: `${name} failed`, why });
  }
  if (state === "waiting" && calls.length === 0) calls.push({ key: "reply", title: `${name} needs your reply` });
  if (endsRun(run, agent)) calls.push({ key: "finished", title: "PR ready" });
  return calls;
}

// Paseo itself raises nothing for the hidden agents of a run. Returns what stops it.
export function notifyHuman(server: PluginServerContext, runs: RunStore, agents: PaseoAgents): () => void {
  // The agents that are looked at again soon.
  const held = new Map<string, NodeJS.Timeout>();

  function find(agentId: string) {
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    // What they were told before a stop still applies after it, and calls them once.
    // The end of the run is news on their other devices also when they set its last result by hand.
    if (!run || !agent || (isHalted(run, agent) && !endsRun(run, agent))) return undefined;
    const calls = callsOf(run, agent, agents);
    const { told = [] } = agent;
    return { run, agent, calls, told, untold: calls.filter(({ key }) => !told.includes(key)) };
  }

  // Returns whether it reached Paseo.
  async function send({ workspaceId, work }: StoredRun, { title, why }: Call): Promise<boolean> {
    const [firstLine = ""] = work.split("\n");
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
    if (!found || found.untold.length === 0) return;
    // Before sending, so that a reload in between doesn't send it again.
    runs.changeAgent(agentId, (agent) => {
      agent.told = found.calls.map(({ key }) => key);
    });
    for (const call of found.untold) {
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

  function check(agentId: string): void {
    const found = find(agentId);
    if (!found) return;
    const { calls, told, untold } = found;
    const current = told.filter((key) => calls.some((call) => call.key === key));
    // At once, so that the same need a moment later counts as a new one.
    if (current.length < told.length) {
      runs.changeAgent(agentId, (agent) => {
        agent.told = current;
      });
    }
    if (untold.length > 0) hold(agentId, HOLD_MS);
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
  };
}
