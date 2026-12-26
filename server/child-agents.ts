import type { PluginServerContext, PluginSessionOpenRequest, PluginSettings } from "@getpaseo/plugin/server";
import type { settingsDocument, SettingsRow } from "../shared/settings";
import { agentSettings, providerAndModel } from "./agent-config";
import { addChildWorkspace, readChildWorkspace } from "./child-workspaces";
import { currentBranch } from "./git";
import { findStageAgent, type RunStore } from "./run-store";
import { rowsFor } from "./runs";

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

// Adds a new agent to the run of the agent that started it, if that has one. Throws to refuse it, before anything of it
// is there.
export async function admitChild(
  paseo: PluginServerContext["paseo"],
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
  const [branch, childWorkspace] = await Promise.all([currentBranch(cwd), readChildWorkspace(paseo, run, workspaceId)]);
  let isStopped = false;
  runs.changeAgent(stageAgent.id, ({ children }, current) => {
    isStopped = current.stopped ?? false;
    if (isStopped) return;
    if (childWorkspace) addChildWorkspace(current, childWorkspace);
    children.push({ id: agentId, parentId, title, workspaceId, branch, created: false, inTurn: false });
  });
  if (isStopped) {
    throw new Error(
      "This agent was not created. The user stopped this run. Create it again once the run is continued.",
    );
  }
}
