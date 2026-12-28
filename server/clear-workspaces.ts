import { existsSync } from "node:fs";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { reasonOf } from "../shared/reason-of";
import { currentNameOf, currentRunBranch, mergeBranches, readBranches } from "./branches";
import { lookAtBranches, othersIn, saveCommits, type Seen } from "./child-workspaces";
import {
  commitAll,
  commitCopies,
  type CopyCommit,
  copiedConfigs,
  currentBranch,
  git,
  hasInnerWork,
  isMerged,
  isOnBranches,
  takeBackCopies,
  uncommittedFiles,
  worktreesInside,
} from "./git";
import type { PaseoAgents } from "./paseo-agents";
import type { KnownBranch, RunStore, StoredChildWorkspace, StoredRun } from "./run-store";
import { endTurnUnheard } from "./stop-run";

type Paseo = PluginServerContext["paseo"];

const COMMIT_MESSAGE = "Save what a child agent left uncommitted";

// An agent that was stopped wakes the one that started it, which can work in the same workspace.
const ATTEMPTS = 5;

async function stopAgents(paseo: Paseo, workspaceId: string): Promise<void> {
  const { entries } = await paseo.agents.list({
    filter: { workspaceId, includeBackground: true },
    page: { limit: 200 },
  });
  const working = entries.filter(({ agent }) => agent.status === "running" || agent.nextTurnPending);
  // Paseo refuses the archive while one that could not be stopped still works.
  await Promise.allSettled(working.map(({ agent }) => paseo.agents.ref(agent.id).cancel()));
}

// Why a worktree cannot be deleted without losing something that a commit on its branch would not save.
async function whyItMustStay(root: string | null): Promise<string | null> {
  if (root === null) return "Git cannot read it.";
  if ((await currentBranch(root)) === null && !(await isOnBranches(root))) {
    return "No branch is checked out in it, so its commits belong to none.";
  }
  if (await hasInnerWork(root)) return "It has another repository inside, with work that a commit here would not save.";
  return null;
}

const NOTHING_TO_SAVE = { saved: [], failure: null };

// Whether the folder that Paseo made for a workspace was left behind when that was archived. A newer workspace with the
// same name can use it by now, and one that was there before stays for whoever has it.
const isLeftBehind = async (paseo: Paseo, { id, directory, isMade }: StoredChildWorkspace) =>
  isMade && existsSync(directory) && (await othersIn(paseo, directory, id)).length === 0;

// Whether the reason why a workspace was not cleared still holds. The human can have dealt with it since.
const isStillKept = async (paseo: Paseo, workspace: StoredChildWorkspace) =>
  existsSync(workspace.directory) &&
  ((await paseo.workspaces.ref(workspace.id).refresh()) !== null || (await isLeftBehind(paseo, workspace)));

interface Archived {
  // Why the workspace is still there, or `null` once it is gone.
  kept: string | null;
  // Its branches right before that.
  look: Seen | null;
}

// Commits what a child agent left, and Paseo's own copies of `paseo.json` after that. Returns the second commit if there is
// one, and why something failed. Paseo refuses the archive while the copies are uncommitted, but takes its teardown
// commands from them during it, so they can't be deleted before.
async function commitLeft(
  root: string,
  directory: string,
  branch: string,
): Promise<{ copy: CopyCommit | null; failure: string | null }> {
  const copies = await copiedConfigs(root, directory);
  const { files } = await uncommittedFiles(root);
  if (copies.length === 0 || files.some((file) => !copies.includes(file))) {
    const failure = await commitAll(root, COMMIT_MESSAGE, copies);
    if (failure !== null) return { copy: null, failure };
  }
  if (copies.length === 0) return { copy: null, failure: null };
  const copy = await commitCopies(root, branch, copies);
  return typeof copy === "string" ? { copy: null, failure: copy } : { copy, failure: null };
}

async function archive(paseo: Paseo, run: StoredRun, child: StoredChildWorkspace): Promise<Archived> {
  let copy: CopyCommit | null = null;
  const takeBack = async () => {
    if (copy) await takeBackCopies(child.directory, child.repository ?? child.directory, copy);
    copy = null;
  };
  try {
    return await tryArchive(paseo, run, child, async (root, branch) => {
      await takeBack();
      const committed = await commitLeft(root, child.directory, branch);
      ({ copy } = committed);
      return committed.failure;
    });
  } finally {
    // The copy can be the human's private file, and would come into the PR with the branch.
    await takeBack();
  }
}

// `commit` commits everything in a worktree to its branch, and returns why that failed.
async function tryArchive(
  paseo: Paseo,
  run: StoredRun,
  child: StoredChildWorkspace,
  commit: (root: string, branch: string) => Promise<string | null>,
): Promise<Archived> {
  const { id, directory, isWorktree } = child;
  const workspace = paseo.workspaces.ref(id);
  const archived = async (look: Seen | null): Promise<Archived> => ({
    kept: (await isLeftBehind(paseo, child)) ? "Paseo archived it, but left its folder behind." : null,
    look,
  });
  let last: Archived = { kept: null, look: null };
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    // Its agents or the human can have archived it.
    if (!(await workspace.refresh())) return archived(last.look);
    await stopAgents(paseo, id);
    const exists = existsSync(directory);
    const root = exists ? await git(directory, "rev-parse", "--show-toplevel") : null;
    const branch = root && (await currentBranch(root));
    const inner = isWorktree && root ? await worktreesInside(root) : [];
    // First, because one of these commits can be the one that is checked out.
    const { saved, failure: unsaved } = root ? await saveCommits(paseo, child, root, inner) : NOTHING_TO_SAVE;
    const stays = isWorktree && exists ? await whyItMustStay(root) : null;
    const look = await lookAtBranches(child, run, { inner, saved });
    if (unsaved !== null) return { kept: `A commit that is on no branch could not get one. ${unsaved}`, look };
    if (stays) return { kept: stays, look };
    // Never with `force`, so that Paseo looks for uncommitted files once more, right before it deletes the folder.
    const { archivedAt, error, warnings = [] } = await workspace.archive();
    if (archivedAt) return archived(look);
    last = { kept: error ?? "Paseo did not archive it.", look };
    const codes = warnings.map(({ code }) => code);
    if (codes.includes("worktree.uncommitted_changes")) {
      const failure = root && branch ? await commit(root, branch) : "No branch is checked out in it.";
      if (failure) return { kept: `Its uncommitted files could not be committed. ${failure}`, look };
    } else if (!codes.includes("agents.running")) {
      break;
    }
  }
  return last;
}

// The branches that are not fully in the run's branch, under the names they have now. Deletes the others that are the
// workspace's own.
async function sortBranches(repository: string, known: KnownBranch[], run: StoredRun): Promise<string[]> {
  const branches = await readBranches(repository);
  const into = currentRunBranch(branches, run);
  const unmerged = new Set<string>();
  for (const one of known) {
    const name = currentNameOf(branches, one);
    if (name === null) continue;
    const mayDelete = one.isOwn && branches.get(name)?.created === one.created;
    if (into === null || !(await isMerged(repository, name, into, { mayDelete }))) unmerged.add(name);
  }
  return [...unmerged];
}

// Returns what clears the marked child workspaces of a run. It resolves once each is archived or is noted as kept.
// Nothing that is uncommitted or unmerged is ever deleted, and every step can be repeated after a restart.
export function openClearing(
  paseo: Paseo,
  runs: RunStore,
  agents: PaseoAgents,
): (workspaceId: string) => Promise<void> {
  // Paseo tells nobody of a turn that ends because the agent is archived with a workspace.
  async function endTurns(runId: string): Promise<void> {
    const children = runs.get(runId)?.agents.flatMap((agent) => agent.children) ?? [];
    for (const { id, inTurn } of children) {
      if (!inTurn) continue;
      try {
        const seen = await agents.look(id);
        if (seen.isGone && !seen.inTurn) runs.changeAnyAgent(id, (child) => endTurnUnheard(child, seen));
      } catch (error) {
        console.error(`Could not look at agent ${id}:`, error);
      }
    }
  }

  async function clearOne(runId: string, workspace: StoredChildWorkspace): Promise<void> {
    const { kept = null, repository } = workspace;
    let result: Archived = { kept: kept !== null && (await isStillKept(paseo, workspace)) ? kept : null, look: null };
    let isDone = true;
    if (workspace.clearing) {
      const run = runs.change(runId, (run) => {
        for (const child of run.agents.flatMap(({ children }) => children)) {
          if (child.workspaceId === workspace.id) child.cleared = true;
        }
      });
      result = await archive(paseo, run, workspace).catch((error: unknown) => {
        // Tried again the next time, for example after a reload of the plugin.
        isDone = false;
        return { kept: reasonOf(error), look: null };
      });
      await endTurns(runId);
    }
    const { look } = result;
    const run = runs.change(runId, ({ childWorkspaces = [] }) => {
      const stored = childWorkspaces.find(({ id }) => id === workspace.id);
      if (stored && look) stored.branches = mergeBranches(look.branches, stored.branches, look.seen);
    });
    const known = run.childWorkspaces?.find(({ id }) => id === workspace.id)?.branches ?? [];
    // One that is gone, such as a clone that was deleted, has no branches left.
    const unmerged = repository === null || !existsSync(repository) ? [] : await sortBranches(repository, known, run);
    runs.change(runId, ({ childWorkspaces = [] }) => {
      const stored = childWorkspaces.find(({ id }) => id === workspace.id);
      if (!stored) return;
      stored.unmerged = unmerged;
      if (result.kept === null) delete stored.kept;
      else stored.kept = result.kept;
      if (isDone) delete stored.clearing;
    });
  }

  async function clearAll(runId: string): Promise<void> {
    // One that was left earlier may have been merged or dealt with since.
    const affected = runs
      .get(runId)
      ?.childWorkspaces?.filter(({ clearing, unmerged, kept }) => clearing || unmerged?.length || kept);
    for (const workspace of affected ?? []) {
      try {
        await clearOne(runId, workspace);
      } catch (error) {
        console.error(`Could not clear workspace ${workspace.id}:`, error);
        runs.change(runId, ({ childWorkspaces = [] }) => {
          const stored = childWorkspaces.find(({ id }) => id === workspace.id);
          if (stored) stored.kept = reasonOf(error);
        });
      }
    }
    // Those in the run's own workspace were archived with it.
    await endTurns(runId);
  }

  // One at a time for each run, because Git locks the repository.
  const last = new Map<string, Promise<void>>();
  function clear(runId: string): Promise<void> {
    const next = (last.get(runId) ?? Promise.resolve())
      .then(() => clearAll(runId))
      .catch((error: unknown) => console.error(`Could not clear the child workspaces of ${runId}:`, error));
    last.set(runId, next);
    return next;
  }

  // What was still marked when the plugin stopped.
  for (const { workspaceId, childWorkspaces = [] } of runs.all()) {
    if (childWorkspaces.some(({ clearing }) => clearing)) void clear(workspaceId);
  }
  return clear;
}
