import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Reason } from "../shared/run";
import { currentBranch, repositoryOf } from "./git";
import type { PaseoAgents } from "./paseo-agents";
import type { RunStore, StoredChildWorkspace, StoredRun } from "./run-store";
import { isWorking } from "./states";

type Paseo = PluginServerContext["paseo"];

export const findByChildWorkspace = (runs: RunStore, workspaceId: string) =>
  runs.all().find(({ childWorkspaces = [] }) => childWorkspaces.some(({ id }) => id === workspaceId));

// What the run notes about the workspace that a child agent starts in. `null` for the run's own, and for one that no
// agent of the run created: the human may have files of their own there.
export async function readChildWorkspace(
  paseo: Paseo,
  run: StoredRun,
  workspaceId: string | null,
): Promise<StoredChildWorkspace | null> {
  if (workspaceId === null || workspaceId === run.workspaceId) return null;
  const found = await paseo.workspaces.ref(workspaceId).refresh();
  const family = [run.workspaceId, ...(run.childWorkspaces ?? []).map(({ id }) => id)];
  if (!found?.workspaceDirectory || !family.includes(found.parentWorkspaceId ?? "")) return null;
  const directory = found.workspaceDirectory;
  const branch = await currentBranch(directory);
  return {
    id: workspaceId,
    directory,
    isWorktree: found.worktreeSlug !== undefined,
    repository: await repositoryOf(directory),
    branches: branch ? [branch] : [],
  };
}

// Several child agents can work in one workspace.
export function addChildWorkspace(run: StoredRun, added: StoredChildWorkspace): void {
  run.childWorkspaces ??= [];
  const known = run.childWorkspaces.find(({ id }) => id === added.id);
  if (known) known.branches = [...new Set([...known.branches, ...added.branches])];
  else run.childWorkspaces.push(added);
}

// Marks the workspaces that the child agents of a stage agent work in, or all of the run. They stay marked until they are
// cleared, so that a restart in the middle doesn't leave any behind.
export function markForClearing(run: StoredRun, agentId?: string): void {
  const agents = run.agents.filter(({ id }) => agentId === undefined || id === agentId);
  const used = new Set(agents.flatMap(({ children }) => children.map(({ workspaceId }) => workspaceId)));
  for (const workspace of run.childWorkspaces ?? []) {
    if (agentId === undefined || used.has(workspace.id)) workspace.clearing = true;
  }
}

export async function childWorkspaceReasons(paseo: Paseo, runs: RunStore, workspaceId: string): Promise<Reason[]> {
  const run = findByChildWorkspace(runs, workspaceId);
  if (!run) return [];
  // None once the human has archived the run's workspace.
  const name = (await paseo.workspaces.ref(run.workspaceId).refresh())?.name ?? run.work.split("\n")[0] ?? "";
  return [
    {
      title: `This workspace belongs to the run “${name}”`,
      detail: "Its child agents work here. New work needs a new workspace.",
      inSettings: false,
      run: run.workspaceId,
    },
  ];
}

function archiveWarnings(run: StoredRun, agents: PaseoAgents) {
  // Paseo itself counts those in the run's own workspace.
  const working = run.agents.flatMap(({ stage, children }) =>
    children
      .filter((child) => child.workspaceId !== run.workspaceId && isWorking(child, agents.get(child.id)))
      .map(() => stage),
  );
  const count = working.length;
  if (count === 0) return [];
  const name = working.every((stage) => stage === "implement") ? "implementer" : "child agent";
  const message =
    count === 1
      ? `1 ${name} of this run is still working in a workspace of its own and will be stopped.`
      : `${count} ${name}s of this run are still working in workspaces of their own and will be stopped.`;
  return [{ code: "children.running", message }];
}

// `clear` clears the marked workspaces of a run.
export function followArchives(
  server: PluginServerContext,
  runs: RunStore,
  agents: PaseoAgents,
  clear: (workspaceId: string) => Promise<void>,
): void {
  // Also for a mere look at what archiving would do, so nothing is changed here.
  server.addHook("workspace.archive.before", async ({ workspace }) => {
    const run = runs.get(workspace.id);
    return { warnings: run ? archiveWarnings(run, agents) : [] };
  });
  server.addHook("workspace.archive.after", async ({ workspace }) => {
    if (!runs.get(workspace.id)?.childWorkspaces) return;
    runs.change(workspace.id, (run) => markForClearing(run));
    await clear(workspace.id);
  });
}
