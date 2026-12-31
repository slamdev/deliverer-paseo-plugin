import { existsSync } from "node:fs";
import type { PluginServerContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { rowSchema, type SettingsRow } from "../shared/settings";
import { agentSettings, providerAndModel } from "./agent-config";
import { addChildWorkspace, readChildWorkspace } from "./child-workspaces";
import { noLongerWaits } from "./dismiss";
import { currentBranch } from "./git";
import type { Settings } from "./parts";
import { listByLabels, type PaseoAgents } from "./paseo-agents";
import {
  findAnyAgent,
  findStageAgent,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  type StoredRun,
} from "./run-store";
import { type Rows, rowsFor } from "./settings-rows";

type Paseo = PluginServerContext["paseo"];

// Paseo's label for the agent that started this one. It removes the label when that agent is archived.
export const PARENT = "paseo.parent-agent-id";

const CHOSEN = "deliverer/chosen";

// Paseo tells what an agent was created with only before it has a parent, and its parent only when it opens. So every
// agent carries the first along to the second.
export function noteChosenSettings(server: PluginServerContext): void {
  server.addHook("agent.create.before", async ({ request }) => {
    const { provider, model = null, thinkingOptionId = null, modeId: mode = null, providerOptions } = request.config;
    // Paseo has already put another level in the place of this one. A child agent also inherits the option alone, from a
    // parent with this level.
    const isUltracode = providerOptions?.ultracode === true && thinkingOptionId === "xhigh";
    const thinking = isUltracode ? "ultracode" : thinkingOptionId;
    return { ...request, metadata: { ...request.metadata, [CHOSEN]: { provider, model, thinking, mode } } };
  });
}

const FIELDS = Object.keys(rowSchema.shape) as (keyof SettingsRow)[];

// `null` in the row is "Provider's choice", which leaves nothing to compare.
function follows(chosen: Partial<SettingsRow>, row: SettingsRow): boolean {
  return FIELDS.every((field) => row[field] === null || row[field] === chosen[field]);
}

// Why a child agent with these settings is refused, or `null` if it is not. The plugin doesn't look which reviewer one
// under Review is meant to be, if any, so each of these rows will do there.
function whyRefused(chosen: Partial<SettingsRow>, { children, reviewers }: Rows): string | null {
  if ([children, ...reviewers.map(({ row }) => row)].some((row) => follows(chosen, row))) return null;
  const inWords = (row: SettingsRow) => {
    // Only this keeps an agent from inheriting Ultra Code, which would turn this level into that one.
    const isInherited = chosen.thinking === "ultracode" && row.thinking === "xhigh" && chosen.provider === row.provider;
    const right = { ...agentSettings(row), ...(isInherited && { features: { ultracode: false } }) };
    return `provider \`${providerAndModel(row)}\` with settings \`${JSON.stringify(right)}\``;
  };
  const right = [
    ...reviewers.map(({ name, row }) => `The reviewer “${name}” uses ${inWords(row)}.`),
    reviewers.length > 0
      ? `Every other agent here uses ${inWords(children)}.`
      : `Agents here use ${inWords(children)}.`,
  ];
  return `This agent was not created. ${right.join(" ")} Create it again with exactly these.`;
}

interface Child extends Pick<StoredChild, "id" | "parentId" | "title" | "workspaceId" | "created" | "uses" | "cost"> {
  cwd: string;
}

// Returns what adds a child agent to the run, with the workspace it works in.
async function readChild(paseo: Paseo, run: StoredRun, { cwd, ...child }: Child) {
  const [branch, workspace] = await Promise.all([
    // The folder of an archived workspace is gone.
    existsSync(cwd) ? currentBranch(cwd) : null,
    readChildWorkspace(paseo, run, child.workspaceId),
  ]);
  return (children: StoredChild[], current: StoredRun) => {
    if (workspace) addChildWorkspace(current, workspace);
    children.push({ ...child, branch, inTurn: false, startedAt: Date.now() });
  };
}

// Adds the child agents to their runs that Paseo created without the plugin, so without a look at their settings.
export async function adoptChildren(paseo: Paseo, runs: RunStore, agents: PaseoAgents): Promise<void> {
  async function adopt(parentId: string): Promise<void> {
    // One at a time, because the workspace of one can be created by another.
    for (const agent of await listByLabels(paseo, { [PARENT]: parentId })) {
      const run = runs.findByAgent(parentId);
      if (!run) return;
      const { id, title, workspaceId = null, cwd } = agent;
      try {
        if (!findAnyAgent(run, id)) {
          // Whoever stores what an agent uses and costs heard of this one before the run knew it.
          const { isGone, uses, cost } = await agents.look(id);
          const stats = { ...(uses && { uses }), ...(cost !== undefined && { cost }) };
          const known = { id, parentId, title, workspaceId, cwd, created: !isGone, ...stats };
          const add = await readChild(paseo, run, known);
          runs.change(run.workspaceId, (current) => {
            const stageAgent = findStageAgent(current, parentId);
            if (stageAgent && !findAnyAgent(current, id)) add(stageAgent.children, current);
          });
        }
        await adopt(id);
      } catch (error) {
        // The others are still added.
        console.error(`Could not add child agent ${id}:`, error);
      }
    }
  }
  // Those of a finished stage agent are at most what the human has asked it for since.
  const parents = runs.all().flatMap((run) => run.agents.filter(({ created, finished }) => created && !finished));
  await Promise.all(
    parents.map(({ id }) =>
      adopt(id).catch((error: unknown) => console.error(`Could not look for child agents of ${id}:`, error)),
    ),
  );
}

// Adds a new agent to the run of the agent that started it, if that has one. Throws to refuse it, before anything of it
// is there.
export async function admitChild(
  paseo: Paseo,
  { agentId, workspaceId, cwd, title, labels, metadata }: PluginSessionOpenRequest,
  runs: RunStore,
  settings: Settings,
): Promise<void> {
  const parentId = labels[PARENT] ?? "";
  const run = runs.findByAgent(parentId);
  const stageAgent = findStageAgent(run, parentId);
  if (!run || !stageAgent) return;
  const rows = rowsFor(await settings.read(), stageAgent.stage);
  if (!rows) {
    // What a child agent says last goes to the one that started it.
    const then = parentId === stageAgent.id ? "Tell the user." : "End your turn with this as your last message.";
    throw new Error(`This agent was not created. The settings of its run cannot be read. ${then}`);
  }
  // A run that was stored without its reviewers has those of today.
  const { reviewers = rows.reviewers } = stageAgent;
  const refused = whyRefused((metadata[CHOSEN] ?? {}) as Partial<SettingsRow>, { ...rows, reviewers });
  if (refused !== null) throw new Error(refused);
  // Paseo shows a plugin neither a workspace without a project nor the agents in it.
  if (workspaceId !== null && !(await paseo.workspaces.ref(workspaceId).refresh())) {
    throw new Error(
      'This agent was not created. The run cannot see its workspace. Create one with `isolation: "worktree"` and start the agent there.',
    );
  }
  const add = await readChild(paseo, run, { id: agentId, parentId, title, workspaceId, cwd, created: false });
  let isStopped = false;
  let dismissed: StoredAgent["dismissed"];
  runs.changeAgent(stageAgent.id, (current, currentRun) => {
    isStopped = currentRun.stopped ?? false;
    ({ dismissed } = current);
    if (!isStopped && !dismissed) add(current.children, currentRun);
    // So that Continue tells it.
    const parent = isStopped && !dismissed && findAnyAgent(currentRun, parentId);
    if (parent) parent.stoppedAtWork = true;
  });
  if (dismissed) throw new Error(`This agent was not created: ${noLongerWaits(dismissed)}`);
  if (isStopped) {
    throw new Error(
      "This agent was not created. The user stopped this run. Create it again once the run is continued.",
    );
  }
}
