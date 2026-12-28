import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Reason } from "../shared/run";
import { isFinished } from "../shared/stages";
import {
  type Branches,
  branchesSeenIn,
  currentRunBranch,
  findLostCommits,
  mergeBranches,
  readBranches,
  worktreeBegan,
} from "./branches";
import { createBranch, git, repositoryOf, worktreesInside } from "./git";
import type { PaseoAgents } from "./paseo-agents";
import {
  isLeftOut,
  type KnownBranch,
  type RunStore,
  type StoredAgent,
  type StoredChildWorkspace,
  type StoredRun,
} from "./run-store";
import { isWorking } from "./states";
import { rowNamesOf } from "./stages";

type Paseo = PluginServerContext["paseo"];

// In seconds. Paseo gives Git two minutes to create a worktree, and creates the workspace after that.
const LONGEST_CREATION = 180;

const topOf = async (directory: string) => (await git(directory, "rev-parse", "--show-toplevel")) ?? directory;

// When the other workspaces in this folder were created. Paseo deletes it only with the last one.
export async function othersIn(paseo: Paseo, root: string, workspaceId: string): Promise<number[]> {
  const { entries } = await paseo.workspaces.list({
    filter: { cwd: root, includeBackground: true },
    page: { limit: 200 },
  });
  return entries.filter(({ id }) => id !== workspaceId).map(({ createdAt }) => Date.parse(createdAt ?? ""));
}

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
  if (!existsSync(directory)) return null;
  const isWorktree = found.worktreeSlug !== undefined;
  const since = Math.floor(Date.parse(found.createdAt ?? "") / 1000) || Math.floor(Date.now() / 1000);
  const [root, runFolder] = await Promise.all([topOf(directory), paseo.workspaces.ref(run.workspaceId).refresh()]);
  const began = isWorktree ? await worktreeBegan(root) : undefined;
  // Without the run's own folder, it can't be told whether this is the same one, which is never cleared.
  if (!runFolder?.workspaceDirectory) return null;
  const others = isWorktree ? await othersIn(paseo, root, workspaceId) : [];
  const isFirst = !others.some((createdAt) => createdAt < Date.parse(found.createdAt ?? ""));
  const workspace: StoredChildWorkspace = {
    id: workspaceId,
    directory,
    isWorktree,
    isMade: isFirst && began !== undefined && Math.abs(since - began) <= LONGEST_CREATION,
    ...(root === (await topOf(runFolder.workspaceDirectory)) && { isRunFolder: true }),
    since,
    repository: await repositoryOf(directory),
    branches: [],
  };
  if (!workspace.isRunFolder) workspace.branches = (await lookAtBranches(workspace, run))?.seen ?? [];
  return workspace;
}

// Several child agents can work in one workspace.
export function addChildWorkspace(run: StoredRun, added: StoredChildWorkspace): void {
  run.childWorkspaces ??= [];
  if (!run.childWorkspaces.some(({ id }) => id === added.id)) run.childWorkspaces.push(added);
}

export interface Seen {
  branches: Branches;
  seen: KnownBranch[];
}

// What can be known of the branches of a child workspace while its folder is there. `inner` are worktrees inside it, and
// `saved` branches that the plugin created for commits without one.
export async function lookAtBranches(
  { directory, isMade, since }: StoredChildWorkspace,
  run: StoredRun,
  { inner = [], saved = [] }: { inner?: string[]; saved?: string[] } = {},
): Promise<Seen | null> {
  if (!existsSync(directory) || (await repositoryOf(directory)) === null) return null;
  const branches = await readBranches(directory);
  const into = currentRunBranch(branches, run);
  const seen: KnownBranch[] = [];
  for (const root of [directory, ...inner]) {
    seen.push(...(await branchesSeenIn(root, branches, { isMade, since, into })));
  }
  for (const name of saved) seen.push({ name, created: branches.get(name)?.created ?? null, isOwn: true });
  return { branches, seen };
}

// Gives a branch to each commit that would be lost with the folder of a workspace. `inner` are worktrees inside it.
export async function saveCommits(
  paseo: Paseo,
  { id, isWorktree }: StoredChildWorkspace,
  root: string,
  inner: string[],
): Promise<{ saved: string[]; failure: string | null }> {
  const saved: string[] = [];
  if (!isWorktree || (await othersIn(paseo, root, id)).length > 0) return { saved, failure: null };
  for (const folder of [root, ...inner]) {
    for (const commit of await findLostCommits(folder)) {
      const name = `detached-${commit.slice(0, 12)}`;
      const failure = await createBranch(folder, name, commit);
      if (failure !== null) return { saved, failure };
      saved.push(name);
    }
  }
  return { saved, failure: null };
}

// Notes them, because an agent or the human can archive the workspace before it is cleared.
async function noteBranches(
  paseo: Paseo,
  runs: RunStore,
  runId: string,
  workspaceId: string | null,
  { isArchived }: { isArchived: boolean },
): Promise<void> {
  const run = runs.get(runId);
  const workspace = run?.childWorkspaces?.find(({ id }) => id === workspaceId);
  if (!run || !workspace || workspace.isRunFolder) return;
  let saved: string[] = [];
  // Clearing has done this itself.
  if (isArchived && !workspace.clearing && existsSync(workspace.directory)) {
    const root = await topOf(workspace.directory);
    const result = await saveCommits(paseo, workspace, root, await worktreesInside(root));
    if (result.failure !== null) console.error(`Could not save the commits of ${workspaceId}: ${result.failure}`);
    saved = result.saved;
  }
  const look = await lookAtBranches(workspace, run, { saved });
  if (!look) return;
  const merge = (known: KnownBranch[]) => mergeBranches(look.branches, known, look.seen);
  if (isDeepStrictEqual(merge(workspace.branches), workspace.branches)) return;
  runs.change(runId, ({ childWorkspaces = [] }) => {
    const stored = childWorkspaces.find(({ id }) => id === workspaceId);
    if (stored) stored.branches = merge(stored.branches);
  });
}

// Marks the workspaces that the child agents of a stage agent work in, without those that it shares with an unfinished
// one, or all of the run. They stay marked until they are cleared, so that a restart in the middle doesn't leave any
// behind.
export function markForClearing(run: StoredRun, agentId?: string): void {
  const usedBy = (agents: StoredAgent[]) =>
    new Set(agents.flatMap(({ children }) => children.map(({ workspaceId }) => workspaceId)));
  const used = usedBy(run.agents.filter(({ id }) => id === agentId));
  const stillUsed = usedBy(run.agents.filter((agent) => agent.id !== agentId && !agent.finished && !isLeftOut(agent)));
  for (const workspace of run.childWorkspaces ?? []) {
    if (workspace.isRunFolder) continue;
    if (agentId === undefined || (used.has(workspace.id) && !stillUsed.has(workspace.id))) workspace.clearing = true;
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

function childrenWarnings(run: StoredRun, agents: PaseoAgents) {
  // Paseo itself counts those in the run's own workspace.
  const working = run.agents.flatMap(({ stage, children }) =>
    children
      .filter((child) => child.workspaceId !== run.workspaceId && isWorking(child, agents.get(child.id)))
      .map(() => stage),
  );
  const count = working.length;
  if (count === 0) return [];
  const name = working.every((stage) => rowNamesOf(stage).children === "implementer") ? "implementer" : "child agent";
  const message =
    count === 1
      ? `1 ${name} of this run is still working in a workspace of its own and will be stopped.`
      : `${count} ${name}s of this run are still working in workspaces of their own and will be stopped.`;
  return [{ code: "children.running", message }];
}

// Paseo can be set to archive a worktree once its PR is merged. A warning keeps it from doing so before Ship's end.
const shipWarnings = (run: StoredRun) =>
  run.agents.some(({ stage }) => stage === "ship") && !isFinished(run)
    ? [
        {
          code: "ship.unfinished",
          message: "This run has not finished Ship: its PR may not be merged, or its rollout not verified.",
        },
      ]
    : [];

// `clear` clears the marked workspaces of a run. Returns what to call for a run whose workspace was archived while the
// plugin was away.
export function followArchives(
  server: PluginServerContext,
  runs: RunStore,
  agents: PaseoAgents,
  clear: (workspaceId: string) => Promise<void>,
): (workspaceId: string) => void {
  async function clearAll(workspaceId: string): Promise<void> {
    const run = runs.get(workspaceId);
    if (!run) return;
    if (run.childWorkspaces) runs.change(workspaceId, (current) => markForClearing(current));
    await clear(workspaceId);
  }
  const note = async (workspaceId: string | null, isArchived: boolean) => {
    const run = workspaceId === null ? undefined : findByChildWorkspace(runs, workspaceId);
    if (!run) return;
    await noteBranches(server.paseo, runs, run.workspaceId, workspaceId, { isArchived }).catch((error: unknown) =>
      console.error(`Could not look at the branches of ${workspaceId}:`, error),
    );
  };
  server.addHook("agent.turn.after", ({ agent }) => note(agent.workspaceId, false));
  // Also for a mere look at what archiving would do, so nothing is marked here.
  server.addHook("workspace.archive.before", async ({ workspace }) => {
    await note(workspace.id, true);
    const run = runs.get(workspace.id);
    return { warnings: run ? [...childrenWarnings(run, agents), ...shipWarnings(run)] : [] };
  });
  server.addHook("workspace.archive.after", ({ workspace }) => clearAll(workspace.id));
  return (workspaceId) => {
    const run = runs.get(workspaceId);
    const children = run?.agents.flatMap((agent) => agent.children) ?? [];
    // Those that were cleared before stay in the run.
    const isLeft = ({ id, isRunFolder }: StoredChildWorkspace) =>
      !isRunFolder && children.some((child) => child.workspaceId === id && !child.cleared);
    if (run?.childWorkspaces?.some(isLeft)) void clearAll(workspaceId);
  };
}
