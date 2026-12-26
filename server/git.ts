import { execCommand } from "@getpaseo/plugin/server";

// What Git prints, or `null` where it fails or takes too long.
export async function git(directory: string, ...args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execCommand("git", args, {
      cwd: directory,
      // Nobody could answer a question for a login. A look at the worktree must not lock it for the agent that works there.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
      timeout: 10_000,
    });
    // Not at the start, where a space means something to `git status`.
    return stdout.trimEnd();
  } catch (error) {
    // Git itself or the folder is missing, which says nothing about the repository.
    if (error instanceof Error && "code" in error && typeof error.code === "string") throw error;
    return null;
  }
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
