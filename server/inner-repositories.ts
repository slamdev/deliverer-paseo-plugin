import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { findLostCommits } from "./branches";
import { git, gitDirOf, gitOrThrow, readIfThere, repositoryOf } from "./git";

const statusOf = (root: string) =>
  gitOrThrow(root, "status", "--porcelain", "-z", "--untracked-files=all", "--ignore-submodules=none");

const isInside = (folder: string, outer: string) => folder === outer || folder.startsWith(outer + path.sep);

// The repositories in the ignored folders of a worktree, where Git doesn't look. They can be deeper down there.
// Looking through them can take a while, so the functions below are given what this has found.
export async function ignoredRepositories(root: string): Promise<string[]> {
  const isGitDir = async (folder: string) => (await git(root, "rev-parse", "--resolve-git-dir", folder)) !== null;
  const ignored = await gitOrThrow(
    root,
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
    "-z",
  );
  const folders = ignored.split("\0").filter((entry) => entry.endsWith("/"));
  const found: string[] = [];
  const pending = folders.map((folder) => path.join(root, folder));
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    const entries = await readdir(folder, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      // A process that still runs there can delete one meanwhile.
      if (error.code === "ENOENT") return [];
      throw error;
    });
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
export async function worktreesAmong(ignored: string[], root: string): Promise<string[]> {
  if (ignored.length === 0) return [];
  const shared = await repositoryOf(root);
  const found: string[] = [];
  for (const folder of ignored) if ((await repositoryOf(folder)) === shared) found.push(folder);
  return found;
}

// Whether a repository inside a worktree holds something that would be gone with it. `outer` is what goes: the folder of
// the worktree, and the one where Git keeps what belongs to it.
async function holdsWorkOfItsOwn(root: string, outer: string[]): Promise<boolean> {
  // One with a remote is a cache of that, such as those of Swift's package manager, unless worktrees belong to it.
  if ((await git(root, "rev-parse", "--is-bare-repository")) === "true") {
    return !(await git(root, "remote")) || existsSync(path.join(root, "worktrees"));
  }
  if ((await statusOf(root)) !== "") return true;
  const repository = await repositoryOf(root);
  if (repository === null) return true;
  if (!(await isAllSaved(root, repository, outer))) return true;
  return hasInnerWork(root, await ignoredRepositories(root), outer);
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
    const isKept = await hasNone("HEAD", "--not", "--branches", "--remotes", "--tags");
    return isKept && (await findLostCommits(root)).length === 0;
  }
  // Without a remote, a tag was never fetched, but made here.
  if ((await git(root, "remote")) === "") return hasNone("--all");
  const fetched = await fetchedCommits(root);
  const branches = await hasNone("--exclude=refs/tags/*", "--glob=refs/*", "--not", "--remotes", ...fetched);
  // One that was fetched for a tag has nothing but that. A tag that was made here is not told apart from it, so what the
  // clone's own log says was made here counts too.
  return (
    branches &&
    (await hasNone("HEAD", "--not", "--remotes", "--tags", ...fetched)) &&
    (await findLostCommits(root, ["--remotes", ...fetched])).length === 0
  );
}

// Whether a worktree has a repository inside it whose work a commit of the worktree would not save. Throws when Git can't
// tell, for example because it took too long.
export async function hasInnerWork(root: string, ignored: string[], outer?: string[]): Promise<boolean> {
  const [status, tracked, gitDir] = await Promise.all([
    statusOf(root),
    gitOrThrow(root, "ls-files", "--stage", "-z"),
    gitDirOf(root),
  ]);
  // With all untracked files listed one by one, only a repository is listed as a folder.
  if (status.split("\0").some((line) => line.startsWith("?? ") && line.endsWith("/"))) return true;
  const submodules = tracked
    .split("\0")
    .filter((line) => line.startsWith("160000 "))
    .map((line) => path.join(root, line.slice(line.indexOf("\t") + 1)))
    // Without it, the submodule was never fetched here.
    .filter((folder) => existsSync(path.join(folder, ".git")));
  for (const folder of [...submodules, ...ignored]) {
    if (await holdsWorkOfItsOwn(folder, outer ?? [root, gitDir])) return true;
  }
  return false;
}
