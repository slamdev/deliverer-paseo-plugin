import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { git, listWorktrees, readIfThere, runGit } from "./git";
import type { StoredChildWorkspace } from "./run-store";

// Paseo copies the human's `paseo.json` into each worktree that it creates, also where that file is private and not
// committed. This is all that knows about these copies.

// The files `paseo.json` in such a state that equal one in another worktree. `isOriginal` picks those, as Git lists them.
async function findCopies(
  root: string,
  directory: string,
  state: RegExp,
  isOriginal: (index: number) => boolean,
): Promise<string[]> {
  const prefix = existsSync(directory) ? ((await git(directory, "rev-parse", "--show-prefix")) ?? "") : "";
  const names = [...new Set(["paseo.json", `${prefix}paseo.json`])].map((name) => `:(top,literal)${name}`);
  const status = await git(
    root,
    "status",
    "--porcelain",
    "-z",
    "--no-renames",
    "--untracked-files=all",
    "--",
    ...names,
  );
  const found = (status ?? "").split("\0").flatMap((line) => (state.test(line) ? line.slice("XY ".length) : []));
  if (found.length === 0) return [];
  // Compared with itself, a changed file would count as a copy and be lost.
  const own = await realpath(root);
  const worktrees = ((await listWorktrees(root)) ?? []).map((worktree) => worktree.root);
  const originals: string[] = [];
  for (const other of worktrees.filter((_, index) => isOriginal(index)).filter(existsSync)) {
    if ((await realpath(other)) !== own) originals.push(other);
  }
  const copies: string[] = [];
  for (const name of found) {
    const content = await readIfThere(path.join(root, name));
    const others = await Promise.all(originals.map((other) => readIfThere(path.join(other, name))));
    if (content !== null && others.includes(content)) copies.push(name);
  }
  return copies;
}

// Those that are in no commit, also if an agent has staged them. The original can be in any other worktree, because
// Paseo also copies from the one that an agent works in.
export const uncommittedCopies = (root: string, directory: string) =>
  findCopies(root, directory, /^(\?\?|A ) /, () => true);

// Those that are as Paseo has put them there. Only the repository's main folder, which Git lists first, has the
// original: in any other one, the file can be the work of an agent that Paseo has copied on.
export const untouchedCopies = (root: string, directory: string) =>
  findCopies(root, directory, /^\?\? /, (index) => index === 0);

export type CopyCommit = NonNullable<StoredChildWorkspace["copyCommit"]>;

const WITHOUT_HOOKS = ["-c", "core.hooksPath=/dev/null"];

// Commits such copies on their own. Paseo archives no worktree with an uncommitted file, but takes its teardown commands
// from this one during that, so it can't be deleted before. Nobody else is to see the commit, so none of the
// repository's hooks runs and nothing signs it. `store` gets what `takeBackCopies` needs before anything can go wrong.
// Returns why it failed, or `null`.
export async function commitCopies(
  root: string,
  branch: string | null,
  copies: string[],
  store: (commit: CopyCommit) => void,
): Promise<string | null> {
  const files = copies.map((file) => `:(top,literal)${file}`);
  const run = async (...args: string[]) => {
    const result = await runGit(root, [...WITHOUT_HOOKS, ...args], { timeout: 60_000 });
    if ("failure" in result) throw new Error(result.failure);
    return result.output;
  };
  try {
    const before = await run("rev-parse", "HEAD");
    await run("add", "--", ...files);
    const tree = await run("write-tree");
    const after = await run("commit-tree", "-p", before, "-m", "Paseo's copy of paseo.json", tree);
    store({ branch, before, after });
    // The reflog tells it like a reset, so that it doesn't count as something that an agent made.
    await run("update-ref", "-m", "reset: to Paseo's copy of paseo.json", "HEAD", after, before);
    return null;
  } catch (error) {
    await git(root, ...WITHOUT_HOOKS, "reset", "--quiet", "--", ...files);
    return error instanceof Error ? error.message : String(error);
  }
}

// Leaves the files as they are. Does nothing if someone has committed on top since.
export async function takeBackCopies(root: string, repository: string, commit: CopyCommit): Promise<void> {
  const { branch, before, after } = commit;
  if (existsSync(root) && (await git(root, "rev-parse", "HEAD")) === after) {
    await git(root, ...WITHOUT_HOOKS, "reset", "--quiet", before);
  } else if (branch !== null && existsSync(repository)) {
    await git(repository, ...WITHOUT_HOOKS, "update-ref", `refs/heads/${branch}`, before, after);
  }
}
