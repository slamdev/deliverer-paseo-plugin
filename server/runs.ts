import { randomUUID } from "node:crypto";
import type { PluginServerContext, PluginSettings } from "@getpaseo/plugin/server";
import { type Reason, startRunRpc } from "../shared/run";
import { rowInEffect, type settingsDocument, type SettingsRow } from "../shared/settings";
import { ROUTES, STAGE_NAMES, type StageId } from "../shared/stages";
import { agentSettings, providerAndModel } from "./agent-config";
import { findAgent, type RunStore, type StoredAgent, type StoredRun, type StoredSkills } from "./run-store";
import { keepTriedSkills, readOwnSkills, type SkillCopies } from "./skills";
import { findStage, firstPrompt, stageAfter } from "./stages";
import { findReasons, findRowFaults } from "./start-checks";

type Paseo = PluginServerContext["paseo"];
type Settings = PluginSettings<typeof settingsDocument.schema>;

const HAS_A_RUN: Reason = {
  title: "This workspace already has a run",
  detail: "New work needs a new workspace.",
  inSettings: false,
};

// It is stored before Paseo knows it, because Paseo asks for its tools while it creates it.
const newAgent = (stage: StageId, skills: StoredSkills): StoredAgent => ({
  id: randomUUID(),
  stage,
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
  const { row, childRow = row } = findStage(id);
  const agent = rowInEffect(rows, row);
  const children = rowInEffect(rows, childRow);
  return agent && children && { agent, children };
}

// Returns before the agent runs: Paseo can take longer for that than the client part may wait for its call.
function createAgent(
  paseo: Paseo,
  runs: RunStore,
  copies: SkillCopies,
  run: StoredRun,
  { id, stage, skills }: StoredAgent,
  rows: Rows,
): void {
  const create = async () =>
    paseo.workspaces.ref(run.workspaceId).agents.create({
      agentId: id,
      title: STAGE_NAMES[stage],
      // Paseo would open a tab for it on every device.
      background: true,
      labels: { "deliverer/run": run.workspaceId, "deliverer/stage": stage },
      config: { provider: providerAndModel(rows.agent), ...agentSettings(rows.agent) },
      prompt: firstPrompt(findStage(stage), copies.read(skills.copy), run, rows.children),
    });
  create().catch((error: unknown) => {
    runs.changeAgent(id, (agent) => {
      // The call can also fail, for example time out, after the agent has started.
      if (agent.created) return;
      const detail = error instanceof Error ? error.message : String(error);
      agent.startFaults = [{ title: "Its start failed", detail, inSettings: false }];
    });
  });
}

// Paseo's call returns only once the agent's first turn has begun, which can take much longer.
export function noteCreatedAgents(server: PluginServerContext, runs: RunStore): void {
  server.addHook("agent.create.after", async ({ agent }) => {
    runs.changeAnyAgent(agent.id, (created) => {
      created.created = true;
      delete created.startFaults;
    });
  });
}

// Starts the next stage once an agent has reported and that turn has ended. Returns what to call after a report, because
// the end of a turn that was cancelled during the call comes before the report.
export function moveRunsOn(
  server: PluginServerContext,
  runs: RunStore,
  copies: SkillCopies,
  settings: Settings,
): (agentId: string) => void {
  const isOver = ({ report, inTurn, finished }: StoredAgent) => report !== undefined && !inTurn && !finished;

  async function moveOn(agentId: string): Promise<void> {
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    if (!run || !agent || !isOver(agent)) return;
    const stage = stageAfter(run.route, agent.stage);
    const stored = await settings.read();
    const rows = stage ? rowsFor(stored, stage) : null;
    const faults = stage ? await findRowFaults(server.paseo, stored, stage) : [];
    const next = stage && newAgent(stage, run.skills ?? keepTriedSkills(copies));
    if (next && faults.length > 0) next.startFaults = faults;
    let started = false;
    const changed = runs.change(run.workspaceId, (current) => {
      const ended = findAgent(current, agentId);
      if (!ended || !isOver(ended)) return;
      ended.finished = true;
      if (next) current.agents.push(next);
      started = true;
    });
    if (started && next && rows && faults.length === 0) createAgent(server.paseo, runs, copies, changed, next, rows);
  }

  const check = (agentId: string) => {
    moveOn(agentId).catch((error: unknown) => console.error(`Could not move on after agent ${agentId}:`, error));
  };
  server.addHook("agent.turn.before", async ({ agent }) => {
    runs.changeAnyAgent(agent.id, (current) => {
      current.inTurn = true;
      if (current.byHuman === "next turn") current.byHuman = "last turn";
      else delete current.byHuman;
    });
  });
  server.addHook("agent.turn.after", async ({ agent, outcome }) => {
    runs.changeAnyAgent(agent.id, (current) => {
      current.inTurn = false;
      current.lastTurn = {
        kind: outcome.kind,
        ...(outcome.kind === "failed" && { message: outcome.error.message }),
      };
    });
    check(agent.id);
  });
  return check;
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
    const reasons = await findReasons(paseo, workspaceId, route, stored, own?.reasons ?? []);
    // After everything that takes time, because another start can come in meanwhile.
    if (runs.get(workspaceId)) return { reasons: [HAS_A_RUN] };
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
