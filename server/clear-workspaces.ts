import { existsSync } from "node:fs";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { reasonOf } from "../shared/reason-of";
import { currentNameOf, currentRunBranch, mergeBranches, readBranches } from "./branches";
import {
  addChildWorkspace,
  findUnusedWorkspaces,
  lookAtBranches,
  othersIn,
  saveCommits,
  type Seen,
  whyItMustStay,
} from "./child-workspaces";
import { commitCopies, type CopyCommit, takeBackCopies, uncommittedCopies } from "./copied-config";
import { commitAll, currentBranch, defaultBranches, git, isMerged, shorten, uncommittedFiles } from "./git";
import { ignoredRepositories, worktreesAmong } from "./inner-repositories";
import type { PaseoAgents } from "./paseo-agents";
import type { KnownBranch, RunStore, StoredChildWorkspace, StoredRun } from "./run-store";
import { endTurnUnheard } from "./turns";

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

type Archive = Awaited<ReturnType<ReturnType<Paseo["workspaces"]["ref"]>["archive"]>> & {
  // Paseo's published type leaves this out.
  directoryLeftBehind?: { reason: string };
};

// How long Paseo can take to delete a folder after it has archived the workspace: its own limit for the teardown
// commands, unless the project sets another one, and the deletion itself.
const DELETION_TAKES_MS = 90_000;

const LEFT_BEHIND = "Paseo archived it, but left its folder behind.";

// Whether the folder that Paseo made for a workspace is still there although that was archived. A newer workspace with
// the same name can use it by now, and one that was there before stays for whoever has it.
const isLeftBehind = async (paseo: Paseo, { id, root, isMade }: StoredChildWorkspace) =>
  isMade && existsSync(root) && (await othersIn(paseo, root, id)).length === 0;

// Whether the reason why a workspace was not cleared still holds. The human can have dealt with it since.
const isStillKept = async (paseo: Paseo, workspace: StoredChildWorkspace) =>
  existsSync(workspace.root) &&
  ((await paseo.workspaces.ref(workspace.id).refresh()) !== null || (await isLeftBehind(paseo, workspace)));

interface Archived {
  // Why the workspace is still there, or `null` once it is gone.
  kept: string | null;
  // Its branches right before that.
  look: Seen | null;
}

// Commits everything that a child agent left, except Paseo's own copies of `paseo.json`. Returns why that failed, or
// `null`.
async function commitLeft(root: string, directory: string): Promise<string | null> {
  const copies = await uncommittedCopies(root, directory);
  const { files } = await uncommittedFiles(root);
  if (copies.length > 0 && files.every((file) => copies.includes(file))) return null;
  if ((await currentBranch(root)) === null) return "No branch is checked out in it.";
  return commitAll(root, COMMIT_MESSAGE, copies);
}

// Archives a child workspace with everything saved that its folder holds. `null` while Paseo is still at it, because
// somebody else has archived the workspace, or the plugin was stopped in the middle. `storeCopy` stores the commit of
// Paseo's copies while there is one: they can be the human's private file, and would come into the PR with the branch.
async function archive(
  paseo: Paseo,
  run: StoredRun,
  child: StoredChildWorkspace,
  mayBeDeleting: () => boolean,
  storeCopy: (commit: CopyCommit | undefined) => void,
): Promise<Archived | null> {
  const { id, root, isWorktree, isRunFolder } = child;
  const workspace = paseo.workspaces.ref(id);
  let { copyCommit } = child;
  const store = (commit: CopyCommit | undefined) => storeCopy((copyCommit = commit));
  const takeBack = async () => {
    if (copyCommit) await takeBackCopies(root, child.repository ?? root, copyCommit);
    if (copyCommit) store(undefined);
  };
  // Over all attempts, because a later one finds nothing left to save.
  const saved: string[] = [];
  let hasCopies = false;
  let last: Archived = { kept: null, look: null };
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const found = await workspace.refresh();
    if (found?.archivingAt) return null;
    // Its agents or the human can have archived it.
    if (!found) {
      const isThere = await isLeftBehind(paseo, child);
      if (isThere && mayBeDeleting()) return null;
      await takeBack();
      return { kept: isThere ? LEFT_BEHIND : null, look: last.look };
    }
    await takeBack();
    await stopAgents(paseo, id);
    let look: Seen | null = null;
    // Nothing is committed in the run's own folder, where it can be the human's.
    if (!isRunFolder) {
      const exists = existsSync(root);
      const top = exists ? await git(root, "rev-parse", "--show-toplevel") : null;
      const ignored = isWorktree && top ? await ignoredRepositories(top) : [];
      const inner = await worktreesAmong(ignored, root);
      // Paseo keeps the folder for the others in it.
      const isLast = isWorktree && exists && (await othersIn(paseo, root, id)).length === 0;
      // First, because one of these commits can be the one that is checked out.
      const unsaved = isLast && top ? await saveCommits(top, inner, saved) : null;
      const stays = isLast ? await whyItMustStay(top, ignored) : null;
      look = await lookAtBranches(child, run, { inner, saved });
      if (unsaved !== null) return { kept: `A commit that is on no branch could not get one. ${unsaved}`, look };
      if (stays) return { kept: stays, look };
    }
    if (hasCopies) {
      // Last of all, so that an agent that was woken meanwhile hardly has the time to commit on top.
      const copies = await uncommittedCopies(root, child.directory);
      const failure = copies.length > 0 ? await commitCopies(root, await currentBranch(root), copies, store) : null;
      if (failure !== null) {
        await takeBack();
        return { kept: `Its uncommitted files could not be committed. ${failure}`, look };
      }
    }
    // Never with `force`, so that Paseo looks for uncommitted files once more, right before it deletes the folder. If the
    // plugin is stopped meanwhile, this throws, but Paseo goes on, and still needs the commit.
    const answer: Archive = await workspace.archive();
    await takeBack();
    const { archivedAt, error, directoryLeftBehind, warnings = [] } = answer;
    if (archivedAt) {
      const isThere = directoryLeftBehind && (await othersIn(paseo, root, id)).length === 0;
      return { kept: isThere ? `${LEFT_BEHIND} ${shorten(directoryLeftBehind.reason)}` : null, look };
    }
    last = { kept: error ?? "Paseo did not archive it.", look };
    const codes = warnings.map(({ code }) => code);
    if (!isRunFolder && codes.includes("worktree.uncommitted_changes")) {
      const failure = await commitLeft(root, child.directory);
      if (failure !== null) return { kept: `Its uncommitted files could not be committed. ${failure}`, look };
      hasCopies = true;
    } else if (!codes.includes("agents.running")) {
      break;
    }
  }
  return last;
}

// The branches that hold work which is not fully in the run's branch, under the names they have now. Deletes those that
// are merged and the workspace's own. `defaults` are the repository's default branches.
async function sortBranches(
  repository: string,
  known: KnownBranch[],
  run: StoredRun,
  defaults: () => Promise<string[]>,
): Promise<string[]> {
  const branches = await readBranches(repository);
  const into = currentRunBranch(branches, run);
  const unmerged = new Set<string>();
  for (const one of known) {
    const name = currentNameOf(branches, one);
    if (name === null) continue;
    const mayDelete = one.isOwn && branches.get(name)?.created === one.created;
    const isDone = into !== null && (await isMerged(repository, name, into, { mayDelete, defaults }));
    if (!isDone && one.hasWork) unmerged.add(name);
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

  const changeOne = (runId: string, id: string, edit: (workspace: StoredChildWorkspace) => void) =>
    runs.change(runId, ({ childWorkspaces = [] }) => {
      const stored = childWorkspaces.find((workspace) => workspace.id === id);
      if (stored) edit(stored);
    });

  // When a workspace was first seen archived with its folder still there.
  const seenAt = new Map<string, number>();
  const mayBeDeleting = (id: string) => {
    const since = seenAt.get(id) ?? Date.now();
    seenAt.set(id, since);
    return Date.now() - since < DELETION_TAKES_MS;
  };
  // The runs that are to be looked at again for that.
  const waiting = new Set<string>();
  function lookLater(runId: string): void {
    if (waiting.has(runId)) return;
    waiting.add(runId);
    setTimeout(() => {
      waiting.delete(runId);
      void clear(runId);
    }, DELETION_TAKES_MS).unref();
  }

  async function archiveOne(runId: string, workspace: StoredChildWorkspace): Promise<void> {
    const { id, clearing, kept } = workspace;
    if (!clearing) {
      if (kept !== undefined && !(await isStillKept(paseo, workspace))) {
        changeOne(runId, id, (stored) => {
          delete stored.kept;
        });
      }
      return;
    }
    const run = runs.change(runId, (run) => {
      for (const child of run.agents.flatMap(({ children }) => children)) {
        if (child.workspaceId === id) child.cleared = true;
      }
    });
    const storeCopy = (commit: CopyCommit | undefined) => {
      changeOne(runId, id, (stored) => {
        if (commit) stored.copyCommit = commit;
        else delete stored.copyCommit;
      });
    };
    const result = await archive(paseo, run, workspace, () => mayBeDeleting(id), storeCopy);
    await endTurns(runId);
    if (!result) return lookLater(runId);
    seenAt.delete(id);
    changeOne(runId, id, (stored) => {
      const { look } = result;
      if (look) stored.branches = mergeBranches(look.branches, stored.branches, look.seen);
      if (result.kept === null) delete stored.kept;
      else stored.kept = result.kept;
      delete stored.clearing;
    });
  }

  async function sortOne(runId: string, id: string, defaults: (repository: string) => Promise<string[]>) {
    const run = runs.get(runId);
    const { repository = null, branches = [], copyCommit } = run?.childWorkspaces?.find((one) => one.id === id) ?? {};
    // With that commit on it, no branch counts as merged.
    if (!run || copyCommit) return;
    // One that is gone, such as a clone that was deleted, has no branches left.
    const isGone = repository === null || !existsSync(repository);
    const unmerged = isGone ? [] : await sortBranches(repository, branches, run, () => defaults(repository));
    changeOne(runId, id, (stored) => void (stored.unmerged = unmerged));
  }

  async function clearAll(runId: string): Promise<void> {
    try {
      const unused = await findUnusedWorkspaces(paseo, runs, runId);
      if (unused.length > 0)
        runs.change(runId, (run) => unused.forEach((workspace) => addChildWorkspace(run, workspace)));
    } catch (error) {
      console.error(`Could not look for unused workspaces of ${runId}:`, error);
    }
    // One that was left earlier may have been merged or dealt with since.
    const affected = (runs.get(runId)?.childWorkspaces ?? []).filter(
      ({ clearing, unmerged, kept }) => clearing || unmerged?.length || kept,
    );
    // Asked for once, because the remote can take its time to answer, or not answer at all.
    const asked = new Map<string, Promise<string[]>>();
    const defaults = (repository: string) => {
      const answer = asked.get(repository) ?? defaultBranches(repository);
      asked.set(repository, answer);
      return answer;
    };
    // Its branches come after all workspaces, because two can share a folder that still uses them.
    for (const step of [
      (workspace: StoredChildWorkspace) => archiveOne(runId, workspace),
      ({ id }: StoredChildWorkspace) => sortOne(runId, id, defaults),
    ]) {
      for (const workspace of affected) {
        try {
          await step(workspace);
        } catch (error) {
          // One that is still marked is tried again the next time, for example after a reload of the plugin.
          console.error(`Could not clear workspace ${workspace.id}:`, error);
          const run = changeOne(runId, workspace.id, (stored) => void (stored.kept = reasonOf(error)));
          // That commit must not stay on the branch until the next stage ends.
          if (run.childWorkspaces?.some(({ copyCommit }) => copyCommit)) lookLater(runId);
        }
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
