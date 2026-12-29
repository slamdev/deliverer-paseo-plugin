import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { reasonOf } from "../../shared/reason-of.ts";
import { type Notes, say } from "./notes.ts";
import type { CodeLook, Leftovers } from "./saved-evidence.ts";
import { endedStages, type StoredRun } from "./stored-run.ts";

const run = promisify(execFile);

async function git(folder: string, ...args: string[]): Promise<string> {
  // A look must not lock a worktree for the agent that works there.
  const options = { env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, timeout: 10_000, maxBuffer: 64 * 1024 ** 2 };
  return (await run("git", ["-C", folder, ...args], options)).stdout;
}

const listed = (output: string) => output.split("\0").filter(Boolean);

const changedOn = async (folder: string, commit: string) =>
  listed(await git(folder, "diff", "--name-only", "--no-renames", "-z", `origin/main...${commit}`));

async function uncommittedIn(folder: string): Promise<string[]> {
  const status = await git(folder, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all");
  return listed(status).map((line) => line.slice("XY ".length));
}

async function listWorktrees(folder: string): Promise<{ folder: string; branch: string | null }[]> {
  // One paragraph for each worktree, with a line for each thing that it says.
  const paragraphs = (await git(folder, "worktree", "list", "--porcelain")).trim().split("\n\n");
  return paragraphs.map((paragraph) => ({
    folder: /^worktree (.+)$/m.exec(paragraph)?.[1] ?? "",
    branch: /^branch refs\/heads\/(.+)$/m.exec(paragraph)?.[1] ?? null,
  }));
}

async function lookAtCode(root: string): Promise<Pick<CodeLook, "worktree" | "branches">> {
  const branch = (await git(root, "branch", "--show-current")).trim() || null;
  const files = new Set([...(await changedOn(root, "HEAD")), ...(await uncommittedIn(root))]);
  const refs = (await git(root, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes")).split("\n");
  const branches: CodeLook["branches"] = [];
  for (const ref of refs.filter((name) => name !== "" && name !== `refs/heads/${branch}`)) {
    const changed = await changedOn(root, ref);
    if (changed.length > 0) branches.push({ name: ref.replace(/^refs\/(heads|remotes)\//, ""), files: changed });
  }
  return { worktree: { branch, files: [...files] }, branches };
}

/** Returns what looks at a run's changed files each time that a stage has ended or Implement has started. */
export function followCode(notes: Notes): (stored: StoredRun) => Promise<void> {
  let last = "";
  return async (stored) => {
    const ended = endedStages(stored);
    const implementStarted = stored.agents.some(({ stage }) => stage === "implement");
    const moment = JSON.stringify([ended, implementStarted]);
    // Known from the first report on, which comes before the first stage ends.
    if (moment === last || ended.length === 0 || stored.root === undefined) return;
    last = moment;
    try {
      notes.code({ ended, implementStarted, ...(await lookAtCode(stored.root)) });
    } catch (error) {
      // The verdict then lacks this look, which is no reason to give up the run.
      say(`Could not look at the changed files: ${reasonOf(error)}`);
    }
  };
}

/** What Git still has of worktrees and uncommitted files, the clone itself first. */
export async function lookAtWorktrees(clone: string): Promise<Leftovers["worktrees"]> {
  const worktrees = await listWorktrees(clone);
  return Promise.all(
    worktrees.map(async (one) => {
      const uncommitted = await uncommittedIn(one.folder).catch((error: unknown) => {
        if (existsSync(one.folder)) throw error;
        return null;
      });
      return { ...one, uncommitted };
    }),
  );
}

/** A worktree at one moment. */
export interface WorktreeNote {
  commit: string;
  // The content of each uncommitted file, because a file can change again without a change of its status.
  uncommitted: Map<string, string | null>;
}

export async function noteWorktree(folder: string): Promise<WorktreeNote> {
  const commit = (await git(folder, "rev-parse", "HEAD")).trim();
  const files = await uncommittedIn(folder);
  return { commit, uncommitted: new Map(files.map((file) => [file, contentOf(path.join(folder, file))])) };
}

function contentOf(file: string): string | null {
  try {
    return readFileSync(file, "base64");
  } catch {
    // It is deleted, or a submodule.
    return null;
  }
}

/** Says what is different in the worktree since this note, or `undefined` if nothing is. */
export async function findChange(folder: string, before: WorktreeNote): Promise<string | undefined> {
  const now = await noteWorktree(folder);
  const isMoved = now.commit !== before.commit;
  const committed = isMoved
    ? listed(await git(folder, "diff", "--name-only", "--no-renames", "-z", before.commit, now.commit))
    : [];
  const uncommitted = [...before.uncommitted.keys(), ...now.uncommitted.keys()].filter(
    (file) => before.uncommitted.get(file) !== now.uncommitted.get(file),
  );
  const files = [...new Set([...committed, ...uncommitted])].toSorted();
  if (files.length === 0 && !isMoved) return undefined;
  const named = files.join(", ") || "no file";
  return isMoved ? `${named}. It is now at commit ${now.commit}` : named;
}
