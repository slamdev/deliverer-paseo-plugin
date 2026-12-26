import type { PluginServerContext, PluginSessionOpenRequest, PluginSettings } from "@getpaseo/plugin/server";
import type { settingsDocument, SettingsRow } from "../shared/settings";
import { agentSettings, providerAndModel } from "./agent-config";
import { addChildWorkspace, readChildWorkspace } from "./child-workspaces";
import { noLongerWaits } from "./dismiss";
import { currentBranch } from "./git";
import type { PaseoAgents } from "./paseo-agents";
import {
  findAnyAgent,
  findStageAgent,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  type StoredRun,
} from "./run-store";
import { rowsFor } from "./runs";

type Paseo = PluginServerContext["paseo"];
type Settings = PluginSettings<typeof settingsDocument.schema>;

// Paseo's label for the agent that started this one. It removes the label when that agent is archived.
export const PARENT = "paseo.parent-agent-id";

const CHOSEN = "deliverer/chosen";

// Paseo tells what an agent was created with only before it has a parent, and its parent only when it opens. So every
// agent carries the first along to the second.
export function noteChosenSettings(server: PluginServerContext): void {
  server.addHook("agent.create.before", async ({ request }) => {
    const { provider, model = null, thinkingOptionId: thinking = null, modeId: mode = null } = request.config;
    return { ...request, metadata: { ...request.metadata, [CHOSEN]: { provider, model, thinking, mode } } };
  });
}

// `null` in the row is "Provider's choice", which leaves nothing to compare.
function follows(chosen: Partial<SettingsRow>, row: SettingsRow): boolean {
  const fields = Object.keys(row) as (keyof SettingsRow)[];
  return fields.every((field) => row[field] === null || row[field] === chosen[field]);
}

interface Child extends Pick<StoredChild, "id" | "parentId" | "title" | "workspaceId"> {
  cwd: string;
}

// Returns what adds a child agent to the run, with the workspace it works in.
async function readChild(paseo: Paseo, run: StoredRun, { cwd, ...child }: Child) {
  const [branch, workspace] = await Promise.all([
    currentBranch(cwd),
    readChildWorkspace(paseo, run, child.workspaceId),
  ]);
  return (children: StoredChild[], current: StoredRun) => {
    if (workspace) addChildWorkspace(current, workspace);
    children.push({ ...child, branch, created: false, inTurn: false });
  };
}

// Adds the child agents to their runs that Paseo created without the plugin, so without a look at their settings.
export async function adoptChildren(paseo: Paseo, runs: RunStore, agents: PaseoAgents): Promise<void> {
  async function adopt(parentId: string): Promise<void> {
    const { entries } = await paseo.agents.list({
      filter: { labels: { [PARENT]: parentId }, includeBackground: true, includeArchived: true },
      sort: [{ key: "created_at", direction: "asc" }],
      // The most that Paseo gives at once.
      page: { limit: 200 },
    });
    // One at a time, because the workspace of one can be created by another.
    for (const { agent } of entries) {
      const run = runs.findByAgent(parentId);
      if (!run) return;
      if (!findAnyAgent(run, agent.id)) {
        const { id, title, workspaceId = null, cwd } = agent;
        const add = await readChild(paseo, run, { id, parentId, title, workspaceId, cwd });
        await agents.look(id);
        runs.change(run.workspaceId, (current) => {
          const stageAgent = findStageAgent(current, parentId);
          if (stageAgent && !findAnyAgent(current, id)) add(stageAgent.children, current);
        });
      }
      await adopt(agent.id);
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
  const row = rowsFor(await settings.read(), stageAgent.stage)?.children;
  if (!row) {
    // What a child agent says last goes to the one that started it.
    const then = parentId === stageAgent.id ? "Tell the user." : "End your turn with this as your last message.";
    throw new Error(`This agent was not created. The settings of its run cannot be read. ${then}`);
  }
  if (!follows((metadata[CHOSEN] ?? {}) as Partial<SettingsRow>, row)) {
    throw new Error(
      `This agent was not created. Agents here use provider \`${providerAndModel(row)}\` with settings \`${JSON.stringify(agentSettings(row))}\`. Create it again with exactly these.`,
    );
  }
  const add = await readChild(paseo, run, { id: agentId, parentId, title, workspaceId, cwd });
  let isStopped = false;
  let dismissed: StoredAgent["dismissed"];
  runs.changeAgent(stageAgent.id, (current, currentRun) => {
    isStopped = currentRun.stopped ?? false;
    ({ dismissed } = current);
    if (!isStopped && !dismissed) add(current.children, currentRun);
  });
  if (dismissed) throw new Error(`This agent was not created: ${noLongerWaits(dismissed)}`);
  if (isStopped) {
    throw new Error(
      "This agent was not created. The user stopped this run. Create it again once the run is continued.",
    );
  }
}
