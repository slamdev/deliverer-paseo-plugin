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
import type { CopyCommit } from "./copied-config";
import { createBranch, currentBranch, git, isKeptByRef, repositoryOf } from "./git";
import { hasInnerWork, ignoredRepositories, worktreesAmong } from "./inner-repositories";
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

const familyOf = ({ workspaceId, childWorkspaces = [] }: StoredRun) => [
  workspaceId,
  ...childWorkspaces.map(({ id }) => id),
];

// What the run notes about the workspace that a child agent starts in. `null` for the run's own, and for one that no
// agent of the run created: the human may have files of their own there.
export async function readChildWorkspace(
  paseo: Paseo,
  run: StoredRun,
  workspaceId: string | null,
): Promise<StoredChildWorkspace | null> {
  if (workspaceId === null || workspaceId === run.workspaceId) return null;
  const found = await paseo.workspaces.ref(workspaceId).refresh();
  if (!found?.workspaceDirectory || !familyOf(run).includes(found.parentWorkspaceId ?? "")) return null;
  const directory = found.workspaceDirectory;
  if (!existsSync(directory)) return null;
  const isWorktree = found.worktreeSlug !== undefined;
  const since = Math.floor(Date.parse(found.createdAt ?? "") / 1000) || Math.floor(Date.now() / 1000);
  const [root, runFolder] = await Promise.all([topOf(directory), paseo.workspaces.ref(run.workspaceId).refresh()]);
  const began = isWorktree ? await worktreeBegan(root) : undefined;
  // It is gone once the run's workspace is archived. Without it, it can't be told whether this is the same one.
  const runRoot = runFolder?.workspaceDirectory ? await topOf(runFolder.workspaceDirectory) : run.root;
  if (runRoot === undefined) return null;
  const others = isWorktree ? await othersIn(paseo, root, workspaceId) : [];
  const isFirst = !others.some((createdAt) => createdAt < Date.parse(found.createdAt ?? ""));
  const workspace: StoredChildWorkspace = {
    id: workspaceId,
    directory,
    root,
    isWorktree,
    isMade: isFirst && began !== undefined && Math.abs(since - began) <= LONGEST_CREATION,
    ...(root === runRoot && { isRunFolder: true }),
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
  const known = run.childWorkspaces.find(({ id }) => id === added.id);
  if (!known) run.childWorkspaces.push(added);
  // It is in use, whatever was said of it before.
  else if (added.kept === undefined) delete known.kept;
}

// The workspaces that agents of a run created and that no child agent was started in, for example because the one that
// created them was cut off. Paseo hides most of them, so nobody else would name them.
export async function findUnusedWorkspaces(
  paseo: Paseo,
  runs: RunStore,
  workspaceId: string,
): Promise<StoredChildWorkspace[]> {
  const { entries } = await paseo.workspaces.list({ filter: { includeBackground: true }, page: { limit: 200 } });
  const isArchived = (await paseo.workspaces.ref(workspaceId).refresh()) === null;
  // After the list, so that an agent that began meanwhile created none of those in it.
  const run = runs.get(workspaceId);
  if (!run) return [];
  // An agent at work may be about to use them.
  if (!isArchived && run.agents.some(({ created, finished, dismissed }) => created && !finished && !dismissed))
    return [];
  const family = familyOf(run);
  const unused: StoredChildWorkspace[] = [];
  for (const { id, parentWorkspaceId } of entries) {
    if (!family.includes(parentWorkspaceId ?? "") || family.includes(id) || runs.get(id)) continue;
    const workspace = await readChildWorkspace(paseo, run, id);
    if (!workspace) continue;
    if (isArchived) workspace.clearing = true;
    else if (!workspace.isRunFolder) workspace.kept = "No child agent was started in it.";
    unused.push(workspace);
  }
  return unused;
}

export interface Seen {
  branches: Branches;
  seen: KnownBranch[];
}

// What can be known of the branches of a child workspace while its folder is there. `inner` are worktrees inside it, and
// `saved` branches that the plugin created for commits without one.
export async function lookAtBranches(
  { root, isMade, since }: StoredChildWorkspace,
  run: StoredRun,
  { inner = [], saved = [] }: { inner?: string[]; saved?: string[] } = {},
): Promise<Seen | null> {
  if (!existsSync(root) || (await repositoryOf(root)) === null) return null;
  const branches = await readBranches(root);
  const into = currentRunBranch(branches, run);
  const seen: KnownBranch[] = [];
  for (const folder of [root, ...inner]) {
    seen.push(...(await branchesSeenIn(folder, branches, { isMade, since, into })));
  }
  for (const name of saved)
    seen.push({ name, created: branches.get(name)?.created ?? null, isOwn: true, hasWork: true });
  return { branches, seen };
}

// Why a worktree cannot be deleted without losing something that a commit on its branch would not save. `ignored` are the
// repositories in its ignored folders. The plugin's own commit there, if any, is not one to keep.
export async function whyItMustStay(
  root: string | null,
  ignored: string[],
  copyCommit?: CopyCommit,
): Promise<string | null> {
  if (root === null) return "Git cannot read it.";
  const isCopy = copyCommit && (await git(root, "rev-parse", "HEAD")) === copyCommit.after;
  if ((await currentBranch(root)) === null && !(await isKeptByRef(root, isCopy ? copyCommit.before : "HEAD"))) {
    return "No branch is checked out in it, so its commits belong to none.";
  }
  if (await hasInnerWork(root, ignored))
    return "It has another repository inside, with work that a commit here would not save.";
  return null;
}

// The commits that would be lost with a worktree, and where each was made. `inner` are worktrees inside it.
async function lostWith(root: string, inner: string[]): Promise<{ folder: string; commit: string }[]> {
  const lost: { folder: string; commit: string }[] = [];
  for (const folder of [root, ...inner]) {
    for (const commit of await findLostCommits(folder)) lost.push({ folder, commit });
  }
  return lost;
}

// Gives a branch to each of those commits, and adds its name to `saved`. Returns why that failed, or `null`.
export async function saveCommits(root: string, inner: string[], saved: string[]): Promise<string | null> {
  for (const { folder, commit } of await lostWith(root, inner)) {
    const name = `detached-${commit.slice(0, 12)}`;
    const failure = await createBranch(folder, name, commit);
    if (failure !== null) return failure;
    saved.push(name);
  }
  return null;
}

// What an agent or the human would lose by archiving a child workspace, and Paseo doesn't warn of itself.
async function lossWarnings(
  paseo: Paseo,
  { id, root, isWorktree, copyCommit }: StoredChildWorkspace,
  ignored: string[],
): Promise<{ code: string; message: string }[]> {
  if (!isWorktree || !existsSync(root) || (await othersIn(paseo, root, id)).length > 0) return [];
  const lost = await lostWith(root, await worktreesAmong(ignored, root));
  const names = lost.map(({ commit }) => commit.slice(0, 12)).join(", ");
  const why = await whyItMustStay(root, ignored, copyCommit);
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
async function noteBranches(
  runs: RunStore,
  runId: string,
  workspaceId: string | null,
  inner: string[] = [],
): Promise<void> {
  const run = runs.get(runId);
  const workspace = run?.childWorkspaces?.find(({ id }) => id === workspaceId);
  if (!run || !workspace || workspace.isRunFolder) return;
  const look = await lookAtBranches(workspace, run, { inner });
  if (!look) return;
  const merge = (known: KnownBranch[]) => mergeBranches(look.branches, known, look.seen);
  if (isDeepStrictEqual(merge(workspace.branches), workspace.branches)) return;
  runs.change(runId, ({ childWorkspaces = [] }) => {
    const stored = childWorkspaces.find(({ id }) => id === workspaceId);
    if (stored) stored.branches = merge(stored.branches);
  });
}

// Marks the workspaces that the child agents of a stage agent work in, without those that it shares with an unfinished
// one. Without an agent all of the run, once its own workspace is archived: then also those in the same folder, which
// Paseo deletes only with the last one. They stay marked until they are cleared, so that a restart in the middle doesn't
// leave any behind.
export function markForClearing(run: StoredRun, agentId?: string): void {
  const usedBy = (agents: StoredAgent[]) =>
    new Set(agents.flatMap(({ children }) => children.map(({ workspaceId }) => workspaceId)));
  const used = usedBy(run.agents.filter(({ id }) => id === agentId));
  const stillUsed = usedBy(run.agents.filter((agent) => agent.id !== agentId && !agent.finished && !isLeftOut(agent)));
  for (const workspace of run.childWorkspaces ?? []) {
    const isDone = !workspace.isRunFolder && used.has(workspace.id) && !stillUsed.has(workspace.id);
    if (agentId === undefined || isDone) workspace.clearing = true;
  }
}

// Another workspace in the same folder has the same branch, too.
export const NEW_WORK = "New work needs a new workspace with the isolation “New worktree”.";

interface OtherRun {
  // Of its own workspace.
  workspaceId: string;
  name: string;
  // Whether this version of the plugin can't read it, so that nobody knows whether it is finished.
  isUnreadable: boolean;
}

// The other unfinished run whose agents work in the folder of a workspace, if any do.
export async function findRunInFolder(
  paseo: Paseo,
  runs: RunStore,
  workspaceId: string,
  // Which of them count, from their stored form. The ones that cannot be read always do.
  counts: (run: StoredRun) => boolean = () => true,
): Promise<OtherRun | undefined> {
  const directoryOf = async (id: string) => (await paseo.workspaces.ref(id).refresh())?.workspaceDirectory;
  const directory = await directoryOf(workspaceId);
  if (!directory) return undefined;
  const root = await topOf(directory);
  // Not one that was archived, whose folder can be there still.
  const isHere = async (id: string) => {
    try {
      const used = await directoryOf(id);
      return Boolean(used && existsSync(used) && (await topOf(used)) === root);
    } catch (error) {
      // Such as a folder that Git may not enter. The others count all the same.
      console.error(`Could not look at the folder of workspace ${id}:`, error);
      return false;
    }
  };
  const others = [
    ...runs
      .all()
      .flatMap((run) => (isFinished(run) || !counts(run) ? [] : [{ id: run.workspaceId, all: familyOf(run) }])),
    ...[...runs.unreadable.keys()].map((id) => ({ id, all: [id] })),
  ];
  for (const { id, all } of others.filter((other) => other.id !== workspaceId)) {
    for (const used of all) {
      if (await isHere(used)) {
        return { workspaceId: id, name: await nameOfRun(paseo, runs, id), isUnreadable: runs.unreadable.has(id) };
      }
    }
  }
  return undefined;
}

// Its workspace has none once the human has archived it.
const nameOfRun = async (paseo: Paseo, runs: RunStore, id: string) =>
  (await paseo.workspaces.ref(id).refresh())?.name ?? runs.get(id)?.work.split("\n")[0] ?? "";

async function folderReasons(paseo: Paseo, runs: RunStore, workspaceId: string): Promise<Reason[]> {
  const run = await findRunInFolder(paseo, runs, workspaceId);
  if (!run) return [];
  const unknown = run.isUnreadable ? "The plugin cannot read that run, so its agents may still be at work. " : "";
  return [
    {
      title: `The run “${run.name}” works in this folder`,
      detail: `${unknown}Two runs would change the same files on the same branch. ${NEW_WORK}`,
      inSettings: false,
      run: run.workspaceId,
    },
  ];
}

/**
 * Why a run cannot go on: another one is at work in its folder, which can have started while the workspace of this one
 * was archived. One that is stopped is in nobody's way, or neither could go on.
 */
export async function whyNotContinued(paseo: Paseo, runs: RunStore, workspaceId: string): Promise<string | null> {
  const other = await findRunInFolder(paseo, runs, workspaceId, ({ stopped }) => !stopped);
  if (!other) return null;
  const way = other.isUnreadable ? "Archive its workspace first." : "Stop that run or archive its workspace first.";
  return `The run “${other.name}” works in the same folder, and both would change the same files on the same branch. ${way}`;
}

export async function childWorkspaceReasons(paseo: Paseo, runs: RunStore, workspaceId: string): Promise<Reason[]> {
  const run = findByChildWorkspace(runs, workspaceId);
  if (!run) return folderReasons(paseo, runs, workspaceId);
  return [
    {
      title: `This workspace belongs to the run “${await nameOfRun(paseo, runs, run.workspaceId)}”`,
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
  run.agents.some(({ stage }) => stage === "merge") && !isFinished(run)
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
  const note = async (workspaceId: string | null, inner?: string[]) => {
    const run = workspaceId === null ? undefined : findByChildWorkspace(runs, workspaceId);
    if (!run) return;
    await noteBranches(runs, run.workspaceId, workspaceId, inner).catch((error: unknown) =>
      console.error(`Could not look at the branches of ${workspaceId}:`, error),
    );
  };
  server.addHook("agent.turn.after", ({ agent }) => note(agent.workspaceId));
  // Also for a mere look at what archiving would do, which can't be told apart, so nothing is changed here but the notes.
  server.addHook("workspace.archive.before", async ({ workspace: { id } }) => {
    const run = runs.get(id);
    if (run) return { warnings: [...childrenWarnings(run, agents), ...shipWarnings(run)] };
    const child = findByChildWorkspace(runs, id)?.childWorkspaces?.find((one) => one.id === id);
    if (!child) return { warnings: [] };
    // An error is a warning too: Paseo then says that the workspace couldn't be checked.
    const ignored = child.isWorktree && existsSync(child.root) ? await ignoredRepositories(child.root) : [];
    await note(id, await worktreesAmong(ignored, child.root));
    return { warnings: await lossWarnings(server.paseo, child, ignored) };
  });
  server.addHook("workspace.archive.after", ({ workspace }) => clearAll(workspace.id));
  return (workspaceId) => {
    const run = runs.get(workspaceId);
    const children = run?.agents.flatMap((agent) => agent.children) ?? [];
    // Those that were cleared before stay in the run.
    const isLeft = ({ id }: StoredChildWorkspace) =>
      children.some((child) => child.workspaceId === id && !child.cleared);
    if (!run?.childWorkspaces?.some(isLeft)) return;
    clearAll(workspaceId).catch((error: unknown) =>
      console.error(`Could not clear the child workspaces of ${workspaceId}:`, error),
    );
  };
}
