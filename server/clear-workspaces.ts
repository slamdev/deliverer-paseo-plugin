import { existsSync } from "node:fs";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { commitAll, currentBranch, currentNameOf, deleteIfMerged, git, hasInnerWork, isOnBranches } from "./git";
import type { PaseoAgents } from "./paseo-agents";
import type { RunStore, StoredChildWorkspace } from "./run-store";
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

interface Archived {
  // Why the workspace is still there, or `null` once it is gone.
  kept: string | null;
  // The branch that was checked out last.
  branch: string | null;
}

async function archive(paseo: Paseo, { id, directory, isWorktree }: StoredChildWorkspace): Promise<Archived> {
  const workspace = paseo.workspaces.ref(id);
  const archived = (branch: string | null): Archived => ({
    kept: isWorktree && existsSync(directory) ? "Paseo archived it, but left its folder behind." : null,
    branch,
  });
  let last: Archived = { kept: null, branch: null };
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    // Its agents or the human can have archived it.
    if (!(await workspace.refresh())) return archived(last.branch);
    await stopAgents(paseo, id);
    const exists = existsSync(directory);
    const root = exists ? await git(directory, "rev-parse", "--show-toplevel") : null;
    const branch = root && (await currentBranch(root));
    const stays = isWorktree && exists ? await whyItMustStay(root) : null;
    if (stays) return { kept: stays, branch };
    // Never with `force`, so that Paseo looks for uncommitted files once more, right before it deletes the folder.
    const { archivedAt, error, warnings = [] } = await workspace.archive();
    if (archivedAt) return archived(branch);
    last = { kept: error ?? "Paseo did not archive it.", branch };
    const codes = warnings.map(({ code }) => code);
    if (codes.includes("worktree.uncommitted_changes")) {
      const failure = root && branch ? await commitAll(root, COMMIT_MESSAGE) : "No branch is checked out in it.";
      if (failure) return { kept: `Its uncommitted files could not be committed. ${failure}`, branch };
    } else if (!codes.includes("agents.running")) {
      break;
    }
  }
  return last;
}

// The branches that are not fully in the run's branch, under the names they have now. Deletes the others.
async function sortBranches({ repository, branches }: StoredChildWorkspace, runBranch?: string): Promise<string[]> {
  if (repository === null) return [];
  const into = runBranch && (await currentNameOf(repository, runBranch));
  const unmerged = new Set<string>();
  for (const branch of branches) {
    const name = await currentNameOf(repository, branch);
    if (name && !(into && (await deleteIfMerged(repository, name, into)))) unmerged.add(name);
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
  async function endTurns(runId: string, workspaceId: string): Promise<void> {
    const children = runs.get(runId)?.agents.flatMap((agent) => agent.children) ?? [];
    for (const { id, inTurn, workspaceId: where } of children) {
      if (!inTurn || where !== workspaceId) continue;
      const seen = await agents.look(id);
      if (seen.isGone && !seen.inTurn) runs.changeAnyAgent(id, endTurnUnheard);
    }
  }

  async function clearOne(runId: string, workspace: StoredChildWorkspace): Promise<void> {
    let result: Archived = { kept: workspace.kept ?? null, branch: null };
    let isDone = true;
    if (workspace.clearing) {
      runs.change(runId, (run) => {
        for (const child of run.agents.flatMap(({ children }) => children)) {
          if (child.workspaceId === workspace.id) child.cleared = true;
        }
      });
      result = await archive(paseo, workspace).catch((error: unknown) => {
        // Tried again the next time, for example after a reload of the plugin.
        isDone = false;
        return { kept: error instanceof Error ? error.message : String(error), branch: null };
      });
      await endTurns(runId, workspace.id).catch((error: unknown) =>
        console.error(`Could not look at the agents of ${workspace.id}:`, error),
      );
    }
    const branches = [...new Set([...workspace.branches, ...(result.branch ? [result.branch] : [])])];
    const unmerged = await sortBranches({ ...workspace, branches }, runs.get(runId)?.branch);
    runs.change(runId, ({ childWorkspaces = [] }) => {
      const stored = childWorkspaces.find(({ id }) => id === workspace.id);
      if (!stored) return;
      stored.branches = [...new Set([...stored.branches, ...branches])];
      stored.unmerged = unmerged;
      if (result.kept === null) delete stored.kept;
      else stored.kept = result.kept;
      if (isDone) delete stored.clearing;
    });
  }

  async function clearAll(runId: string): Promise<void> {
    // One that was left earlier may have been merged since.
    const affected = runs.get(runId)?.childWorkspaces?.filter(({ clearing, unmerged }) => clearing || unmerged?.length);
    for (const workspace of affected ?? []) await clearOne(runId, workspace);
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
