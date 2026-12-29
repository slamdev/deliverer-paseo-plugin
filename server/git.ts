import { existsSync } from "node:fs";
import { readdir, readFile, realpath } from "node:fs/promises";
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
      maxBuffer: 256 * 1024 * 1024,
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

// A look at the worktree must not lock it for the agent that works there. `LC_ALL` keeps what Git says in English.
const LOOK = { env: { GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" }, timeout: 10_000 };

// What Git prints, or `null` where it fails or takes too long.
export async function git(directory: string, ...args: string[]): Promise<string | null> {
  const result = await runGit(directory, args, LOOK);
  return "output" in result ? result.output : null;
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
    ["add", "--all", "--", ".", ...without.map((file) => `:(top,exclude,literal)${file}`)],
    ["commit", "--quiet", "--message", message],
  ]) {
    // The repository's own hooks run too, and can take minutes.
    const result = await runGit(root, args, { timeout: 300_000 });
    if ("failure" in result) return result.failure;
  }
  return null;
}

// The files `paseo.json` that are not committed and equal the one in another worktree. Paseo puts such a copy into each
// worktree that it creates.
export async function copiedConfigs(root: string, directory: string): Promise<string[]> {
  const prefix = (await git(directory, "rev-parse", "--show-prefix")) ?? "";
  const names = new Set(["paseo.json", `${prefix}paseo.json`]);
  const listed = await git(root, "ls-files", "--others", "--exclude-standard", "-z", "--", ...names);
  // Compared with itself, a changed file would count as a copy and be lost.
  const own = await realpath(root);
  const worktrees = ((await listWorktrees(root)) ?? []).map((worktree) => worktree.root).filter(existsSync);
  const others = (await Promise.all(worktrees.map((other) => realpath(other)))).filter((other) => other !== own);
  const copied: string[] = [];
  for (const name of listed?.split("\0").filter(Boolean) ?? []) {
    const content = await readIfThere(path.join(root, name));
    const originals = await Promise.all(others.map((other) => readIfThere(path.join(other, name))));
    if (originals.includes(content)) copied.push(name);
  }
  return copied;
}

export interface CopyCommit {
  branch: string;
  before: string;
  after: string;
}

// Commits such copies on their own, so that this can be taken back. Without the repository's hooks, because nobody else
// sees the commit.
export async function commitCopies(root: string, branch: string, copies: string[]): Promise<CopyCommit | string> {
  const before = await git(root, "rev-parse", "HEAD");
  for (const args of [
    ["add", "--", ...copies.map((file) => `:(top,literal)${file}`)],
    ["commit", "--quiet", "--no-verify", "--message", "Paseo's copy of paseo.json"],
  ]) {
    const result = await runGit(root, args, { timeout: 60_000 });
    if ("failure" in result) return result.failure;
  }
  const after = await git(root, "rev-parse", "HEAD");
  return before && after ? { branch, before, after } : "Git cannot tell what it committed.";
}

// Does nothing if the branch has moved on since.
export async function takeBackCopies(root: string | null, repository: string, commit: CopyCommit): Promise<void> {
  const { branch, before, after } = commit;
  if (root === null || !existsSync(root)) {
    await git(repository, "update-ref", `refs/heads/${branch}`, before, after);
  } else if ((await currentBranch(root)) === branch && (await git(root, "rev-parse", "HEAD")) === after) {
    // Leaves the files as they are.
    await git(root, "reset", "--quiet", before);
  }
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

const readIfThere = async (file: string) => (existsSync(file) ? (await readFile(file, "utf8")).trim() : null);

// Where Git notes the branch that a rebase or a bisect in a worktree goes back to. It lists that worktree as detached.
const RETURNS_TO = ["rebase-merge/head-name", "rebase-apply/head-name", "BISECT_START"];

// The worktrees of a repository with what Git says about each, without those whose folder is gone.
async function listWorktrees(directory: string): Promise<{ root: string; lines: string[] }[] | null> {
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
    const gitDir = existsSync(root) ? await gitDirOf(root) : null;
    if (gitDir === null) continue;
    for (const file of RETURNS_TO) {
      if (names.includes((await readIfThere(path.join(gitDir, file))) ?? "")) return true;
    }
  }
  return false;
}

// Whether every commit of a branch is in the other one too. Deletes it then if it may, unless a worktree uses it or it is
// the default branch.
export async function isMerged(
  directory: string,
  branch: string,
  into: string,
  { mayDelete }: { mayDelete: boolean },
): Promise<boolean> {
  const commit = await commitOf(directory, branch);
  if (commit === null) return false;
  if ((await git(directory, "merge-base", "--is-ancestor", commit, `refs/heads/${into}`)) === null) return false;
  if (!mayDelete) return true;
  if (branch === into || (await defaultBranches(directory)).includes(branch)) return true;
  if (await isInUse(directory, branch)) return true;
  // Not `git branch -D`, which would also delete a commit that was made since the look above.
  const deleted = await git(directory, "update-ref", "-d", `refs/heads/${branch}`, commit);
  if (deleted === null) return false;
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

const statusOf = (root: string) =>
  git(root, "status", "--porcelain", "-z", "--untracked-files=all", "--ignore-submodules=none");

const gitDirOf = (root: string) => git(root, "rev-parse", "--absolute-git-dir");

const isInside = (folder: string, outer: string) => folder === outer || folder.startsWith(outer + path.sep);

// The repositories in the ignored folders of a worktree, where Git doesn't look. They can be deeper down there.
async function ignoredRepositories(root: string): Promise<string[]> {
  const isGitDir = async (folder: string) => (await git(root, "rev-parse", "--resolve-git-dir", folder)) !== null;
  const ignored = await git(root, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z");
  if (ignored === null) throw new Error(`Git cannot list the ignored files of ${root}`);
  const folders = ignored.split("\0").filter((entry) => entry.endsWith("/"));
  const found: string[] = [];
  const pending = folders.map((folder) => path.join(root, folder));
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    const entries = await readdir(folder, { withFileTypes: true });
    const names = new Set(entries.map(({ name }) => name));
    // Something else can have that name too, such as an empty file among the data of a test.
    const isRepository = names.has(".git") && (await isGitDir(path.join(folder, ".git")));
    const isBare = ["HEAD", "objects", "refs"].every((name) => names.has(name)) && (await isGitDir(folder));
    if (isRepository || isBare) found.push(folder);
    else for (const entry of entries) if (entry.isDirectory()) pending.push(path.join(folder, entry.name));
  }
  return found;
}

// The other worktrees of the same repository that are in its ignored folders. An agent can create them for its own.
export async function worktreesInside(root: string): Promise<string[]> {
  const shared = await repositoryOf(root);
  const found: string[] = [];
  for (const folder of await ignoredRepositories(root)) if ((await repositoryOf(folder)) === shared) found.push(folder);
  return found;
}

// Whether a repository inside a worktree holds something that would be gone with it. `outer` is what goes: the folder of
// the worktree, and the one where Git keeps what belongs to it.
async function holdsWorkOfItsOwn(root: string, outer: string[]): Promise<boolean> {
  if ((await statusOf(root)) !== "") return true;
  const repository = await repositoryOf(root);
  if (repository === null) return true;
  if (!(await isAllSaved(root, repository, outer))) return true;
  return hasInnerWork(root, outer);
}

// The commits that Git has only fetched into a repository, although no branch of the remote may have them. A submodule can
// be pinned to such a one.
async function fetchedCommits(root: string): Promise<string[]> {
  const shallow = await git(root, "rev-parse", "--path-format=absolute", "--git-path", "shallow");
  const fetched = new Set((shallow && (await readIfThere(shallow)))?.split("\n") ?? []);
  const readLog = async (revision: string) =>
    (await git(root, "log", "--walk-reflogs", "--no-show-signature", "--format=%H %gs", revision))?.split("\n") ?? [];
  const [log, branchLog] = await Promise.all([readLog("HEAD"), readLog("--branches")]);
  // Git drops the oldest entries first, and with one of them it could drop that a commit was made here.
  if (/^\S+ clone: /.test(log.at(-1) ?? "")) {
    const hashOf = (entry: string) => entry.split(" ", 1)[0] ?? "";
    const isMade = (entry: string) => !/^\S+ (?:branch|checkout|clone|reset): /i.test(entry);
    const made = new Set([...log, ...branchLog].filter(isMade).map(hashOf));
    for (const commit of log.map(hashOf)) if (!made.has(commit)) fetched.add(commit);
  }
  return [...fetched].filter(Boolean);
}

async function isAllSaved(root: string, repository: string, outer: string[]): Promise<boolean> {
  const hasNone = async (...commits: string[]) =>
    (await git(root, "rev-list", "--ignore-missing", "--max-count=1", ...commits)) === "";
  // One that is kept elsewhere keeps its branches.
  if (!outer.some((folder) => isInside(repository, folder))) {
    return hasNone("HEAD", "--not", "--branches", "--remotes", "--tags");
  }
  // Without a remote, a tag was never fetched, but made here.
  if ((await git(root, "remote")) === "") return hasNone("--all");
  const fetched = await fetchedCommits(root);
  const branches = await hasNone("--exclude=refs/tags/*", "--glob=refs/*", "--not", "--remotes", ...fetched);
  // One that was fetched for a tag has nothing but that.
  return branches && (await hasNone("HEAD", "--not", "--remotes", "--tags", ...fetched));
}

// Whether a worktree has a repository inside it whose work a commit of the worktree would not save.
export async function hasInnerWork(root: string, outer?: string[]): Promise<boolean> {
  const [status, tracked, gitDir] = await Promise.all([
    statusOf(root),
    git(root, "ls-files", "--stage", "-z"),
    gitDirOf(root),
  ]);
  if (status === null || tracked === null || gitDir === null) return true;
  // With all untracked files listed one by one, only a repository is listed as a folder.
  if (status.split("\0").some((line) => line.startsWith("?? ") && line.endsWith("/"))) return true;
  const submodules = tracked
    .split("\0")
    .filter((line) => line.startsWith("160000 "))
    .map((line) => path.join(root, line.slice(line.indexOf("\t") + 1)))
    // Without it, the submodule was never fetched here.
    .filter((folder) => existsSync(path.join(folder, ".git")));
  for (const folder of [...submodules, ...(await ignoredRepositories(root))]) {
    if (await holdsWorkOfItsOwn(folder, outer ?? [root, gitDir])) return true;
  }
  return false;
}

// Whether the commit that is checked out belongs to a branch.
export const isOnBranches = async (root: string) =>
  Boolean(await git(root, "for-each-ref", "--count=1", "--contains", "HEAD", "refs/heads"));
