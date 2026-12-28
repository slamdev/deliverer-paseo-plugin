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
import { createBranch, currentBranch, git, hasInnerWork, isOnBranches, repositoryOf, worktreesInside } from "./git";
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

// Why a worktree cannot be deleted without losing something that a commit on its branch would not save.
export async function whyItMustStay(root: string | null): Promise<string | null> {
  if (root === null) return "Git cannot read it.";
  if ((await currentBranch(root)) === null && !(await isOnBranches(root))) {
    return "No branch is checked out in it, so its commits belong to none.";
  }
  if (await hasInnerWork(root)) return "It has another repository inside, with work that a commit here would not save.";
  return null;
}

// The commits that would be lost with the folder of a workspace, and where each was made. `inner` are worktrees inside it.
async function lostWith(
  paseo: Paseo,
  { id, isWorktree }: StoredChildWorkspace,
  root: string,
  inner: string[],
): Promise<{ folder: string; commit: string }[]> {
  if (!isWorktree || (await othersIn(paseo, root, id)).length > 0) return [];
  const lost: { folder: string; commit: string }[] = [];
  for (const folder of [root, ...inner]) {
    for (const commit of await findLostCommits(folder)) lost.push({ folder, commit });
  }
  return lost;
}

// Gives a branch to each of those commits.
export async function saveCommits(
  paseo: Paseo,
  workspace: StoredChildWorkspace,
  root: string,
  inner: string[],
): Promise<{ saved: string[]; failure: string | null }> {
  const saved: string[] = [];
  for (const { folder, commit } of await lostWith(paseo, workspace, root, inner)) {
    const name = `detached-${commit.slice(0, 12)}`;
    const failure = await createBranch(folder, name, commit);
    if (failure !== null) return { saved, failure };
    saved.push(name);
  }
  return { saved, failure: null };
}

// What an agent or the human would lose by archiving a child workspace, and Paseo doesn't warn of itself.
async function lossWarnings(
  paseo: Paseo,
  workspace: StoredChildWorkspace,
): Promise<{ code: string; message: string }[]> {
  const { id, directory, isWorktree, isRunFolder } = workspace;
  if (isRunFolder || !isWorktree || !existsSync(directory)) return [];
  const root = await topOf(directory);
  if ((await othersIn(paseo, root, id)).length > 0) return [];
  const lost = await lostWith(paseo, workspace, root, await worktreesInside(root));
  const names = lost.map(({ commit }) => commit.slice(0, 12)).join(", ");
  const why = await whyItMustStay(root);
  return [
    ...(lost.length > 0
      ? [
          {
            code: "commits.on_no_branch",
            message: `These commits are on no branch and will be deleted: ${names}. Give each a branch first, with \`git branch <name> <commit>\`.`,
          },
        ]
      : []),
    ...(why === null ? [] : [{ code: "work.not_saved", message: why }]),
  ];
}

// Notes them, because an agent or the human can archive the workspace before it is cleared.
async function noteBranches(runs: RunStore, runId: string, workspaceId: string | null): Promise<void> {
  const run = runs.get(runId);
  const workspace = run?.childWorkspaces?.find(({ id }) => id === workspaceId);
  if (!run || !workspace || workspace.isRunFolder) return;
  const look = await lookAtBranches(workspace, run);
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

// Another workspace in the same folder has the same branch, too.
export const NEW_WORK = "New work needs a new workspace with the isolation “New worktree”.";

// The unfinished run whose agents work in the folder of a workspace, if any do.
async function findRunInFolder(paseo: Paseo, runs: RunStore, workspaceId: string): Promise<StoredRun | undefined> {
  const directoryOf = async (id: string) => (await paseo.workspaces.ref(id).refresh())?.workspaceDirectory;
  const directory = await directoryOf(workspaceId);
  if (!directory) return undefined;
  const root = await topOf(directory);
  for (const run of runs.all()) {
    if (run.workspaceId === workspaceId || isFinished(run)) continue;
    // Not those that were archived, whose folder can be there still.
    for (const id of [run.workspaceId, ...(run.childWorkspaces ?? []).map((child) => child.id)]) {
      const used = await directoryOf(id);
      if (used && (await topOf(used)) === root) return run;
    }
  }
  return undefined;
}

async function folderReasons(paseo: Paseo, runs: RunStore, workspaceId: string): Promise<Reason[]> {
  const run = await findRunInFolder(paseo, runs, workspaceId);
  if (!run) return [];
  const name = (await paseo.workspaces.ref(run.workspaceId).refresh())?.name ?? run.work.split("\n")[0] ?? "";
  return [
    {
      title: `The run “${name}” works in this folder`,
      detail: `Two runs would change the same files on the same branch. ${NEW_WORK}`,
      inSettings: false,
      run: run.workspaceId,
    },
  ];
}

export async function childWorkspaceReasons(paseo: Paseo, runs: RunStore, workspaceId: string): Promise<Reason[]> {
  const run = findByChildWorkspace(runs, workspaceId);
  if (!run) return folderReasons(paseo, runs, workspaceId);
  // None once the human has archived the run's workspace.
  const name = (await paseo.workspaces.ref(run.workspaceId).refresh())?.name ?? run.work.split("\n")[0] ?? "";
  return [
    {
      title: `This workspace belongs to the run “${name}”`,
      detail: `Its child agents work here. ${NEW_WORK}`,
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
  const note = async (workspaceId: string | null) => {
    const run = workspaceId === null ? undefined : findByChildWorkspace(runs, workspaceId);
    if (!run) return;
    await noteBranches(runs, run.workspaceId, workspaceId).catch((error: unknown) =>
      console.error(`Could not look at the branches of ${workspaceId}:`, error),
    );
  };
  server.addHook("agent.turn.after", ({ agent }) => note(agent.workspaceId));
  // Also for a mere look at what archiving would do, which can't be told apart, so nothing is changed here but the notes.
  server.addHook("workspace.archive.before", async ({ workspace: { id } }) => {
    await note(id);
    const run = runs.get(id);
    if (run) return { warnings: [...childrenWarnings(run, agents), ...shipWarnings(run)] };
    const child = findByChildWorkspace(runs, id)?.childWorkspaces?.find((one) => one.id === id);
    // An error is a warning too: Paseo then says that the workspace couldn't be checked.
    return { warnings: child ? await lossWarnings(server.paseo, child) : [] };
  });
  server.addHook("workspace.archive.after", ({ workspace }) => clearAll(workspace.id));
  return (workspaceId) => {
    const run = runs.get(workspaceId);
    const children = run?.agents.flatMap((agent) => agent.children) ?? [];
    // Those that were cleared before stay in the run.
    const isLeft = ({ id, isRunFolder }: StoredChildWorkspace) =>
      !isRunFolder && children.some((child) => child.workspaceId === id && !child.cleared);
    if (!run?.childWorkspaces?.some(isLeft)) return;
    clearAll(workspaceId).catch((error: unknown) =>
      console.error(`Could not clear the child workspaces of ${workspaceId}:`, error),
    );
  };
}
