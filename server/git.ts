import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { execCommand } from "@getpaseo/plugin/server";

// A hook can print a line for each file of the repository, and the reason of a failure is stored and shown.
const LONGEST_FAILURE = 2000;

export const shorten = (text: string) => (text.length > LONGEST_FAILURE ? `… ${text.slice(-LONGEST_FAILURE)}` : text);

export async function runGit(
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
      maxBuffer: 256 * 1024 * 1024,
    });
    // Not at the start, where a space means something to `git status`.
    return { output: stdout.trimEnd() };
  } catch (error) {
    // Git itself or the folder is missing, which says nothing about the repository.
    if (error instanceof Error && "code" in error && typeof error.code === "string") throw error;
    const { stderr = "", killed = false } = error as { stderr?: string; killed?: boolean };
    return { failure: killed ? "Git took too long." : shorten(stderr.trim() || String(error)) };
  }
}

// A look at the worktree must not lock it for the agent that works there. `LC_ALL` keeps what Git says in English.
const LOOK = { env: { GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" }, timeout: 10_000 };

// What Git prints, or `null` where it fails or takes too long.
export async function git(directory: string, ...args: string[]): Promise<string | null> {
  const result = await runGit(directory, args, LOOK);
  return "output" in result ? result.output : null;
}

// The same for what must not be taken for an answer when it fails.
export async function gitOrThrow(directory: string, ...args: string[]): Promise<string> {
  const result = await runGit(directory, args, LOOK);
  if ("failure" in result) throw new Error(result.failure);
  return result.output;
}

// Why Git cannot work in a folder, or `null` if it can.
export async function findRepositoryFault(directory: string): Promise<{ isNone: boolean; failure: string } | null> {
  const result = await runGit(directory, ["rev-parse", "--git-dir"], LOOK);
  if ("output" in result) return null;
  return { isNone: result.failure.startsWith("fatal: not a git repository (or any"), failure: result.failure };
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

// Relative to the repository root. A folder that is new as a whole counts as one. `failure` says why Git listed none.
export async function uncommittedFiles(directory: string): Promise<{ files: string[]; failure: string | null }> {
  const args = ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=normal"];
  const result = await runGit(directory, args, LOOK);
  if ("failure" in result) return { files: [], failure: result.failure };
  return { files: result.output.split("\0").flatMap((line) => line.slice("XY ".length) || []), failure: null };
}

// Commits everything that is in the worktree and not ignored, except `without`. Returns why that failed, or `null`.
export async function commitAll(root: string, message: string, without: string[] = []): Promise<string | null> {
  for (const args of [
    // An agent can have staged them.
    ...(without.length > 0 ? [["reset", "--quiet", "--", ...without.map((file) => `:(top,literal)${file}`)]] : []),
    ["add", "--all", "--", ".", ...without.map((file) => `:(top,exclude,literal)${file}`)],
    ["commit", "--quiet", "--message", message],
  ]) {
    // The repository's own hooks run too, and can take minutes.
    const result = await runGit(root, args, { timeout: 300_000 });
    if ("failure" in result) return result.failure;
  }
  return null;
}

// Returns why that failed, or `null`.
export async function createBranch(root: string, name: string, commit: string): Promise<string | null> {
  const result = await runGit(root, ["branch", "--no-track", name, commit], { timeout: 10_000 });
  return "failure" in result ? result.failure : null;
}

// The folder that all worktrees of a repository share. It is there for as long as the repository is.
export const repositoryOf = (directory: string) =>
  git(directory, "rev-parse", "--path-format=absolute", "--git-common-dir");

const commitOf = (directory: string, branch: string) =>
  git(directory, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`);

export const readIfThere = async (file: string) => (existsSync(file) ? (await readFile(file, "utf8")).trim() : null);

// Where Git notes the branch that a rebase or a bisect in a worktree goes back to. It lists that worktree as detached.
const RETURNS_TO = ["rebase-merge/head-name", "rebase-apply/head-name", "BISECT_START"];

// The worktrees of a repository with what Git says about each, without those whose folder is gone.
export async function listWorktrees(directory: string): Promise<{ root: string; lines: string[] }[] | null> {
  const list = await git(directory, "worktree", "list", "--porcelain");
  const entries = list?.split("\n\n").map((entry) => entry.split("\n")) ?? null;
  return (
    entries
      ?.filter((lines) => !lines.some((line) => line.startsWith("prunable")))
      .map((lines) => ({ root: lines[0]?.slice("worktree ".length) ?? "", lines })) ?? null
  );
}

// Whether a worktree has the branch checked out, or will again.
async function isInUse(directory: string, branch: string): Promise<boolean> {
  const worktrees = await listWorktrees(directory);
  if (worktrees === null) return true;
  const names = [branch, `refs/heads/${branch}`];
  for (const { root, lines } of worktrees) {
    if (lines.includes(`branch refs/heads/${branch}`)) return true;
    const gitDir = existsSync(root) ? await git(root, "rev-parse", "--absolute-git-dir") : null;
    if (gitDir === null) continue;
    for (const file of RETURNS_TO) {
      if (names.includes((await readIfThere(path.join(gitDir, file))) ?? "")) return true;
    }
  }
  return false;
}

// Whether every commit of a branch is in the other one too. Deletes it then if it may, unless a worktree uses it or it is
// one of the default branches, which are asked for only then.
export async function isMerged(
  directory: string,
  branch: string,
  into: string,
  { mayDelete, defaults }: { mayDelete: boolean; defaults: () => Promise<string[]> },
): Promise<boolean> {
  const commit = await commitOf(directory, branch);
  if (commit === null) return false;
  if ((await git(directory, "merge-base", "--is-ancestor", commit, `refs/heads/${into}`)) === null) return false;
  if (!mayDelete) return true;
  if (branch === into || (await defaults()).includes(branch)) return true;
  if (await isInUse(directory, branch)) return true;
  // Not `git branch -D`, which would also delete a commit that was made since the look above.
  const deleted = await git(directory, "update-ref", "-d", `refs/heads/${branch}`, commit);
  // It can also have failed because of a lock.
  if (deleted === null) return (await commitOf(directory, branch)) === commit;
  await git(directory, "config", "--remove-section", `branch.${branch}`);
  return true;
}

// Without a window that asks for a login on the machine where Paseo runs, as in Paseo's own fetch in the background.
async function askedDefaultBranch(directory: string, remote: string): Promise<string | undefined> {
  const { GIT_SSH, GIT_SSH_COMMAND } = process.env;
  // A program of the human's own may not know the option.
  const isPlainSsh = !GIT_SSH && !GIT_SSH_COMMAND && !(await git(directory, "config", "core.sshCommand"));
  const env = {
    ...LOOK.env,
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    SSH_ASKPASS_REQUIRE: "never",
    GCM_INTERACTIVE: "0",
    ...(isPlainSsh && { GIT_SSH_COMMAND: "ssh -o BatchMode=yes" }),
  };
  const args = ["-c", "credential.interactive=false", "ls-remote", "--symref", remote, "HEAD"];
  const result = await runGit(directory, args, { ...LOOK, env });
  return /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec("output" in result ? result.output : "")?.[1];
}

// The remote's, or the usual names where that isn't known. What a clone has noted of it stays when the forge renames it,
// so `isFresh` also asks the remote, which can take a moment. Both count then: a remote that is a working copy answers
// with whatever is checked out there.
export async function defaultBranches(directory: string, { isFresh = false } = {}): Promise<string[]> {
  const remotes = (await git(directory, "remote"))?.split("\n") ?? [];
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  if (remote) {
    const head = `refs/remotes/${remote}/`;
    const noted = (await git(directory, "symbolic-ref", "--quiet", `${head}HEAD`))?.slice(head.length);
    const asked = isFresh || !noted ? await askedDefaultBranch(directory, remote) : undefined;
    const known = [asked, noted].filter((branch) => branch !== undefined);
    if (known.length > 0) return known;
  }
  return ["main", "master"];
}

export const gitDirOf = (root: string) => gitOrThrow(root, "rev-parse", "--absolute-git-dir");

// Whether a branch, a tag or a remote's branch has a commit.
export const isKeptByRef = async (root: string, commit: string) =>
  Boolean(
    await git(root, "for-each-ref", "--count=1", "--contains", commit, "refs/heads", "refs/remotes", "refs/tags"),
  );
