import { randomUUID } from "node:crypto";
import type { PluginServerContext, PluginSettings } from "@getpaseo/plugin/server";
import { type Reason, startRunRpc } from "../shared/run";
import { rowInEffect, type settingsDocument, type SettingsRow } from "../shared/settings";
import { ROUTES, type StageId } from "../shared/stages";
import { agentSettings, providerAndModel } from "./agent-config";
import { childWorkspaceReasons, markForClearing } from "./child-workspaces";
import type { Start } from "./catch-up";
import { needsMapAgent, queueTickets, startableTickets } from "./map-tickets";
import type { PaseoAgents } from "./paseo-agents";
import {
  findAgent,
  nameOf,
  type RunStore,
  type StoredAgent,
  type StoredRun,
  type StoredSkills,
  type StoredTicket,
  withChildren,
} from "./run-store";
import { keepTriedSkills, readOwnSkills, type SkillCopies } from "./skills";
import { findStage, firstPrompt, stageAfter } from "./stages";
import { findReasons, findRowFaults } from "./start-checks";
import { endsRun, isOver } from "./states";

type Paseo = PluginServerContext["paseo"];
type Settings = PluginSettings<typeof settingsDocument.schema>;

// Holds the run's workspace, on every agent that the plugin starts.
export const RUN_LABEL = "deliverer/run";

const HAS_A_RUN: Reason = {
  title: "This workspace already has a run",
  detail: "New work needs a new workspace.",
  inSettings: false,
};

// It is stored before Paseo knows it, because Paseo asks for its tools while it creates it.
export const newAgent = (stage: StageId, skills: StoredSkills, ticket?: StoredTicket): StoredAgent => ({
  id: randomUUID(),
  stage,
  ...(ticket && { ticket }),
  skills,
  created: false,
  rounds: [],
  inTurn: false,
  finished: false,
  children: [],
});

interface Rows {
  agent: SettingsRow;
  children: SettingsRow;
}

// The settings of a stage's agent and of its child agents. None while the Default row is not set.
export function rowsFor(settings: Awaited<ReturnType<Settings["read"]>>, id: StageId): Rows | null {
  if (settings.status !== "ready") return null;
  const { rows } = settings.values;
  const { row, childRow = row } = findStage({ stage: id });
  const agent = rowInEffect(rows, row);
  const children = rowInEffect(rows, childRow);
  return agent && children && { agent, children };
}

// The longest title that Paseo takes.
const TITLE_LENGTH = 200;

// What Paseo answers if it was itself restarted during an earlier try. It takes the same id for no other agent then.
const OUTCOME_UNKNOWN = "agent_request_outcome_unknown";

// The ids of the agents that Paseo is creating.
const starting = new Set<string>();

// Returns before the agent runs: Paseo can take longer for that than the client part may wait for its call. `onUnknown`
// is called instead of noting a failure when Paseo no longer knows what became of an earlier try.
function createAgent(
  paseo: Paseo,
  runs: RunStore,
  copies: SkillCopies,
  run: StoredRun,
  agent: StoredAgent,
  rows: Rows,
  onUnknown?: () => void,
): void {
  const { id, stage, ticket, skills } = agent;
  const create = async () =>
    paseo.workspaces.ref(run.workspaceId).agents.create({
      agentId: id,
      // Paseo goes on creating it when the plugin is reloaded, and the next try then gets the same agent.
      idempotencyKey: id,
      title: nameOf(agent).slice(0, TITLE_LENGTH),
      // Paseo would open a tab for it on every device.
      background: true,
      labels: {
        [RUN_LABEL]: run.workspaceId,
        "deliverer/stage": stage,
        ...(ticket && { "deliverer/ticket": ticket.reference }),
      },
      config: { provider: providerAndModel(rows.agent), ...agentSettings(rows.agent) },
      prompt: firstPrompt(findStage(agent), copies.read(skills.copy), run, rows.children, agent),
    });
  starting.add(id);
  const created = create().finally(() => starting.delete(id));
  created.then(
    // Also when the hook that tells of it came during a reload.
    () => noteCreated(runs, id),
    (error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      if (detail === OUTCOME_UNKNOWN && onUnknown) return onUnknown();
      runs.changeAgent(id, (failed) => {
        // The call can also fail, for example time out, after the agent has started.
        if (!failed.created) failed.startFaults = [{ title: "Its start failed", detail, inSettings: false }];
      });
    },
  );
}

const noteCreated = (runs: RunStore, agentId: string) =>
  runs.changeAnyAgent(agentId, (created) => {
    created.created = true;
    delete created.startFaults;
  });

// Paseo's call returns only once the agent's first turn has begun, which can take much longer.
export function noteCreatedAgents(server: PluginServerContext, runs: RunStore): void {
  server.addHook("agent.create.after", async ({ agent }) => noteCreated(runs, agent.id));
}

export interface Moving {
  // To be called after a report, because the end of a turn that was cancelled during the call comes before the report.
  moveOn(agentId: string): void;
  // Starts an agent that has none in Paseo yet, with today's settings.
  startAgain(workspaceId: string, agentId: string): void;
}

// Starts the next stage once an agent has reported and that turn has ended. On Work the map it starts an agent for each
// ticket as soon as that can start, and a map agent when no ticket is left.
export function moveRunsOn(
  server: PluginServerContext,
  runs: RunStore,
  copies: SkillCopies,
  settings: Settings,
  agents: PaseoAgents,
  clear: (workspaceId: string) => Promise<void>,
  start: Start,
): Moving {
  async function moveOn(agentId: string): Promise<void> {
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    if (!run || !agent || !isOver(agent)) return;
    const stage = stageAfter(run.route, agent);
    // The report counts, and what follows from it waits until the run is continued.
    if (stage && run.stopped) return;
    const stored = await settings.read();
    const rows = stage ? rowsFor(stored, stage) : null;
    const faults = stage ? await findRowFaults(server.paseo, stored, stage) : [];
    const next = stage && newAgent(stage, run.skills ?? keepTriedSkills(copies));
    if (next && faults.length > 0) next.startFaults = faults;
    let started = false;
    const changed = runs.change(run.workspaceId, (current) => {
      const ended = findAgent(current, agentId);
      if (!ended || !isOver(ended) || (stage && current.stopped)) return;
      ended.finished = true;
      // The report was all that the run needed of a turn that a stop cut off.
      for (const one of withChildren(ended)) delete one.stoppedAtWork;
      markForClearing(current, agentId);
      queueTickets(current, ended);
      if (next) current.agents.push(next);
      // The human's stop came too late.
      if (endsRun(current, ended)) delete current.stopped;
      started = true;
    });
    if (started) void clear(run.workspaceId);
    if (started && next && rows && faults.length === 0) createAgent(server.paseo, runs, copies, changed, next, rows);
  }

  async function goOnWithMap(workspaceId: string): Promise<void> {
    const run = runs.get(workspaceId);
    if (!run || !(run.waitingTickets?.length || needsMapAgent(run))) return;
    const stored = await settings.read();
    const cap = stored.status === "ready" ? stored.values.parallelConversations : 1;
    // What each new agent works on. The map agent has no ticket.
    const findWork = (current: StoredRun) => {
      if (current.stopped) return [];
      return needsMapAgent(current) ? [undefined] : startableTickets(current, cap, agents);
    };
    if (findWork(run).length === 0) return;
    const rows = rowsFor(stored, "workTheMap");
    const faults = await findRowFaults(server.paseo, stored, "workTheMap");
    const started: StoredAgent[] = [];
    const changed = runs.change(workspaceId, (current) => {
      // Anew, because another agent may have reported or failed meanwhile.
      const work = findWork(current);
      // One is enough to show why none can start.
      for (const ticket of faults.length > 0 ? work.slice(0, 1) : work) {
        const agent = newAgent("workTheMap", current.skills ?? keepTriedSkills(copies), ticket);
        if (faults.length > 0) agent.startFaults = faults;
        current.waitingTickets = current.waitingTickets?.filter((waiting) => waiting !== ticket);
        current.agents.push(agent);
        started.push(agent);
      }
    });
    if (!rows || faults.length > 0) return;
    for (const agent of started) createAgent(server.paseo, runs, copies, changed, agent, rows);
  }

  // A ticket can start when another one was reported, when a failed agent goes on, or when the human raises the cap.
  const checkMap = (workspaceId: string) => {
    // Every map is checked again once they do.
    if (!start.hooksWork()) return;
    goOnWithMap(workspaceId).catch((error: unknown) =>
      console.error(`Could not go on with the map of ${workspaceId}:`, error),
    );
  };
  runs.subscribe(checkMap);
  const checkAllMaps = () => runs.all().forEach(({ workspaceId }) => checkMap(workspaceId));
  settings.subscribe(checkAllMaps);
  agents.subscribe((agentId) => {
    const run = runs.findByAgent(agentId);
    if (run) checkMap(run.workspaceId);
  });

  const check = (agentId: string) => {
    moveOn(agentId).catch((error: unknown) => console.error(`Could not move on after agent ${agentId}:`, error));
  };

  // Starts an agent whose start was cut off when the plugin or Paseo stopped, or failed.
  async function startAgain(workspaceId: string, agentId: string): Promise<void> {
    if (starting.has(agentId)) return;
    const earlier = server.paseo.agents.ref(agentId);
    const found = await earlier.refresh();
    const agent = findAgent(runs.get(workspaceId), agentId);
    if (!agent || agent.created || agent.dismissed) return;
    if (found) {
      // It never got its first prompt, and Paseo cannot give that again.
      earlier.archive().catch((error: unknown) => console.error(`Could not archive agent ${agentId}:`, error));
      return startUnderNewId(workspaceId, agentId);
    }
    await startStored(workspaceId, agentId, () => void startUnderNewId(workspaceId, agentId));
  }

  async function startUnderNewId(workspaceId: string, agentId: string): Promise<void> {
    const id = randomUUID();
    runs.changeAgent(agentId, (agent) => {
      agent.id = id;
    });
    await startStored(workspaceId, id);
  }

  async function startStored(workspaceId: string, agentId: string, onUnknown?: () => void): Promise<void> {
    // Its first prompt names the branches that this leaves, and it works where the agent before it did.
    if (findAgent(runs.get(workspaceId), agentId)?.replaces) await clear(workspaceId);
    const stored = await settings.read();
    const { stage } = findAgent(runs.get(workspaceId), agentId) ?? {};
    if (!stage) return;
    const rows = rowsFor(stored, stage);
    const faults = await findRowFaults(server.paseo, stored, stage);
    const run = runs.get(workspaceId);
    const agent = findAgent(run, agentId);
    if (!run || !agent || agent.dismissed || run.stopped) return;
    if (rows && faults.length === 0) return createAgent(server.paseo, runs, copies, run, agent, rows, onUnknown);
    runs.changeAgent(agentId, (current) => {
      current.startFaults = faults;
    });
  }

  const startOne = (workspaceId: string, agentId: string) => {
    startAgain(workspaceId, agentId).catch((error: unknown) =>
      console.error(`Could not start agent ${agentId}:`, error),
    );
  };

  const cutOffStarts = runs
    .all()
    .flatMap(({ workspaceId, agents: stageAgents }) =>
      stageAgents
        .filter(({ created, startFaults, dismissed }) => !created && !startFaults && !dismissed)
        .map(({ id }) => ({ id, workspaceId })),
    );
  void start.caughtUp.then(() => {
    checkAllMaps();
    runs.all().forEach((run) => run.agents.forEach(({ id }) => check(id)));
    for (const { id, workspaceId } of cutOffStarts) startOne(workspaceId, id);
  });
  const cancelledAt = new Map<string, number>();
  server.addHook("agent.turn.before", async ({ agent }) => {
    // A turn that Paseo starts with its own news can come first and take the mark. The human's message then replaces it
    // at once, while Paseo keeps its news back for two seconds after a turn was cancelled.
    const replaces = Date.now() - (cancelledAt.get(agent.id) ?? 0) < 1000;
    runs.changeAnyAgent(agent.id, (current) => {
      current.inTurn = true;
      if (current.byHuman === "next turn" || (replaces && current.byHuman)) current.byHuman = "last turn";
      else delete current.byHuman;
    });
  });
  server.addHook("agent.turn.after", async ({ agent, turnId, outcome }) => {
    if (outcome.kind === "canceled") cancelledAt.set(agent.id, Date.now());
    else cancelledAt.delete(agent.id);
    runs.changeAnyAgent(agent.id, (current) => {
      current.inTurn = false;
      if (turnId) current.endedTurnId = turnId;
      delete current.notStopped;
      current.lastTurn = {
        kind: outcome.kind,
        ...(outcome.kind === "failed" && { message: outcome.error.message }),
      };
    });
    check(agent.id);
  });
  return { moveOn: check, startAgain: startOne };
}

export function handleStartRun(
  server: PluginServerContext,
  runs: RunStore,
  copies: SkillCopies,
  settings: Settings,
): void {
  server.handle(startRunRpc, async ({ workspaceId, route, work }) => {
    const stored = await settings.read();
    // Not the caller's client, which ends with this call.
    const { paseo } = server;
    const directory = stored.status === "ready" ? stored.values.skillsDirectory : null;
    // Read once, so that what was checked is what the run gets.
    const own = directory === null ? null : { directory, ...readOwnSkills(directory) };
    const reasons = [
      ...(await childWorkspaceReasons(paseo, runs, workspaceId)),
      ...(await findReasons(paseo, workspaceId, route, stored, own?.reasons ?? [])),
    ];
    // After everything that takes time, because another start can come in meanwhile.
    if (runs.get(workspaceId) || runs.unreadable.has(workspaceId)) return { reasons: [HAS_A_RUN] };
    const stage = ROUTES[route][0];
    const rows = rowsFor(stored, stage);
    if (!rows || reasons.length > 0) return { reasons };
    const skills = own && { from: "directory" as const, directory: own.directory, copy: copies.keep(own.skills) };
    const agent = newAgent(stage, skills ?? keepTriedSkills(copies));
    const run: StoredRun = { format: 1, workspaceId, route, work, ...(skills && { skills }), agents: [agent] };
    runs.add(run);
    createAgent(paseo, runs, copies, run, agent, rows);
    return { reasons: [] };
  });
}
