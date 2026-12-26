import { existsSync } from "node:fs";
import path from "node:path";
import { execCommand } from "@getpaseo/plugin/server";

async function runGit(
  directory: string,
  args: string[],
  { env, timeout }: { env?: NodeJS.ProcessEnv; timeout: number },
): Promise<{ output: string } | { failure: string }> {
  try {
    const { stdout } = await execCommand("git", args, {
      cwd: directory,
      // Nobody could answer a question for a login.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env },
      timeout,
    });
    // Not at the start, where a space means something to `git status`.
    return { output: stdout.trimEnd() };
  } catch (error) {
    // Git itself or the folder is missing, which says nothing about the repository.
    if (error instanceof Error && "code" in error && typeof error.code === "string") throw error;
    const { stderr = "", killed = false } = error as { stderr?: string; killed?: boolean };
    return { failure: killed ? "Git took too long." : stderr.trim() || String(error) };
  }
}

// What Git prints, or `null` where it fails or takes too long.
export async function git(directory: string, ...args: string[]): Promise<string | null> {
  // A look at the worktree must not lock it for the agent that works there.
  const result = await runGit(directory, args, { env: { GIT_OPTIONAL_LOCKS: "0" }, timeout: 10_000 });
  return "output" in result ? result.output : null;
}

export async function currentBranch(directory: string): Promise<string | null> {
  // Without `--short`, which writes a branch differently when a tag has the same name.
  const head = await git(directory, "symbolic-ref", "--quiet", "HEAD");
  return head?.slice("refs/heads/".length) || null;
}

// Whether the branch once had the other name. Git keeps a branch's history of names, and starts a new one for a branch
// that was only created from another.
export async function wasRenamed(directory: string, from: string, to: string): Promise<boolean> {
  const changes = await git(directory, "reflog", "show", "--format=%gs", `refs/heads/${to}`);
  return changes?.split("\n").some((change) => change.startsWith(`Branch: renamed refs/heads/${from} to `)) ?? false;
}

// Relative to the repository root. A folder that is new as a whole counts as one.
export async function uncommittedFiles(directory: string): Promise<string[]> {
  const status = await git(directory, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=normal");
  return (status ?? "").split("\0").flatMap((line) => line.slice("XY ".length) || []);
}

// Commits everything that is in the worktree and not ignored. Returns why that failed, or `null`.
export async function commitAll(root: string, message: string): Promise<string | null> {
  for (const args of [
    ["add", "--all"],
    ["commit", "--quiet", "--message", message],
  ]) {
    // The repository's own hooks run too, and can take minutes.
    const result = await runGit(root, args, { timeout: 300_000 });
    if ("failure" in result) return result.failure;
  }
  return null;
}

// The folder that all worktrees of a repository share. It is there for as long as the repository is.
export const repositoryOf = (directory: string) =>
  git(directory, "rev-parse", "--path-format=absolute", "--git-common-dir");

const commitOf = (directory: string, branch: string) =>
  git(directory, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`);

// The name that a branch has now, or `null` if it is gone.
export async function currentNameOf(directory: string, branch: string): Promise<string | null> {
  if ((await commitOf(directory, branch)) !== null) return branch;
  const search = `--grep-reflog=Branch: renamed refs/heads/${branch} to `;
  const found = await git(directory, "log", "--walk-reflogs", "--branches", "--fixed-strings", search, "--format=%gD");
  const name = found?.split("\n")[0]?.replace(/@\{[^}]*\}$/, "");
  return name && (await commitOf(directory, name)) !== null ? name : null;
}

// Whether every commit of a branch is in the other one too. Deletes it then, unless a worktree has it checked out or it
// is the default branch.
export async function deleteIfMerged(directory: string, branch: string, into: string): Promise<boolean> {
  const commit = await commitOf(directory, branch);
  if (commit === null) return false;
  if ((await git(directory, "merge-base", "--is-ancestor", commit, `refs/heads/${into}`)) === null) return false;
  const worktrees = await git(directory, "worktree", "list", "--porcelain");
  const isInUse = worktrees?.split("\n").includes(`branch refs/heads/${branch}`) ?? true;
  if (isInUse || branch === into || (await defaultBranches(directory)).includes(branch)) return true;
  // Not `git branch -D`, which would also delete a commit that was made since the look above.
  const deleted = await git(directory, "update-ref", "-d", `refs/heads/${branch}`, commit);
  if (deleted === null) return false;
  await git(directory, "config", "--remove-section", `branch.${branch}`);
  return true;
}

// The remote's, or the usual names where that isn't known.
export async function defaultBranches(directory: string): Promise<string[]> {
  const remotes = (await git(directory, "remote"))?.split("\n") ?? [];
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  if (remote) {
    const head = `refs/remotes/${remote}/`;
    const noted = await git(directory, "symbolic-ref", "--quiet", `${head}HEAD`);
    if (noted) return [noted.slice(head.length)];
    const asked = await git(directory, "ls-remote", "--symref", remote, "HEAD");
    const [, branch] = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(asked ?? "") ?? [];
    if (branch) return [branch];
  }
  return ["main", "master"];
}

const statusOf = (root: string) =>
  git(root, "status", "--porcelain", "-z", "--untracked-files=all", "--ignore-submodules=none");

// Whether a repository inside another one holds something that would be gone with its folder.
async function holdsWorkOfItsOwn(root: string): Promise<boolean> {
  if ((await statusOf(root)) !== "") return true;
  const own = await git(root, "rev-list", "--max-count=1", "--all", "HEAD", "--not", "--remotes", "--tags");
  return own !== "" || (await hasInnerWork(root));
}

// Whether a worktree has a repository inside it whose work a commit of the worktree would not save.
export async function hasInnerWork(root: string): Promise<boolean> {
  const [status, tracked] = await Promise.all([statusOf(root), git(root, "ls-files", "--stage", "-z")]);
  if (status === null || tracked === null) return true;
  // With all untracked files listed one by one, only a repository is listed as a folder.
  if (status.split("\0").some((line) => line.startsWith("?? ") && line.endsWith("/"))) return true;
  const inner = tracked
    .split("\0")
    .filter((line) => line.startsWith("160000 "))
    .map((line) => path.join(root, line.slice(line.indexOf("\t") + 1)))
    // Without it, the submodule was never fetched here.
    .filter((folder) => existsSync(path.join(folder, ".git")));
  for (const folder of inner) if (await holdsWorkOfItsOwn(folder)) return true;
  return false;
}

// Whether the commit that is checked out belongs to a branch.
export const isOnBranches = async (root: string) =>
  Boolean(await git(root, "for-each-ref", "--count=1", "--contains", "HEAD", "refs/heads"));
