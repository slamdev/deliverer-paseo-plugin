import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Settings } from "../../shared/settings.ts";
import { worktree } from "../state-folder.ts";
import { createTarget, IN_REPO, REPO, runGh, targetOf } from "../test-repo.ts";
import { say } from "./notes.ts";
import type { Throwaway } from "./throwaway.ts";
import type { Work } from "./works.ts";

const row = (model: string) => ({ provider: "claude", model, thinking: null, mode: "auto" });
export const ROWS = { default: row("claude-opus-5-6"), implementer: row("claude-sonnet-5-6") };

export type Rows = typeof ROWS;

export interface Sheet {
  // All of it, for the made-up human.
  text: string;
  // The command that submits the work, word for word.
  command: string;
}

export function readSheet(work: Work): Sheet {
  const file = path.join(worktree, "docs/tech/whole-run-sheet.md");
  const text = readFileSync(file, "utf8");
  const command = new RegExp(`^## ${work}\n\n> (/deliver .+)$`, "im").exec(text)?.[1];
  if (command === undefined) throw new Error(`${file} has no work "${work}"`);
  return { text, command };
}

// In the throwaway's home, so that `down` deletes it.
const projectsOf = ({ folder }: Throwaway) => path.join(folder, "home/projects");

/** The folder of the run's clone of the test repository. */
export const cloneOf = (throwaway: Throwaway) => path.join(projectsOf(throwaway), path.basename(REPO));

interface Workspace {
  workspaceId: string;
  // The folder of its worktree.
  cwd: string;
}

/**
 * Starts the throwaway Paseo, with both of Claude's reviewers on or off, and returns a workspace on a branch of the test
 * repository's clone.
 */
export async function setUp(throwaway: Throwaway, name: string, review: boolean): Promise<Workspace> {
  say("Starting the throwaway Paseo, with your Claude and GitHub logins");
  await throwaway.dev("up", "--with", "claude", "--github");

  // Where Paseo keeps what the plugin's settings screen saves.
  const settings = path.join(throwaway.folder, "paseo/plugin-settings/deliverer/settings.json");
  mkdirSync(path.dirname(settings), { recursive: true });
  const reviewer = { isOn: review, row: ROWS.default };
  const values = {
    rows: ROWS,
    review: { codeReview: reviewer, securityReview: reviewer, custom: [] } satisfies Settings["review"],
  };
  writeFileSync(settings, JSON.stringify({ version: 1, values }));
  // The run outline follows the reviewers from the plugin's start on, and a change of the file alone tells it nothing.
  if (review) await throwaway.dev("reload");

  say(`Cloning ${REPO}`);
  const projects = projectsOf(throwaway);
  mkdirSync(projects, { recursive: true });
  await throwaway.cli("clone", REPO, "--protocol", "https", "--dir", projects);
  const source = ["--isolation", "worktree", "--path", cloneOf(throwaway)];
  const branch = ["--title", name, "--new-branch", name];
  return throwaway.cli<Workspace>("workspace", "create", ...source, ...branch);
}

/**
 * Opens a draft PR from the run's branch into a target branch of its own. Implement takes an open PR over and keeps its
 * target, so no agent has to be told of it.
 */
export function openDraft({ folder }: Throwaway, name: string, worktreeOfRun: string): void {
  say(`Opening a draft PR into ${targetOf(name)}`);
  createTarget(runGh, name);
  // With the throwaway's made-up Git identity.
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(folder, "home/.gitconfig") };
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: worktreeOfRun, env, timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
  // GitHub refuses a PR without a commit of its own.
  git("commit", "--quiet", "--allow-empty", "--message", "Start this branch");
  git("push", "--quiet", "--set-upstream", "origin", name);
  const text = ["--title", name, "--body", "The work of this branch goes here."];
  runGh(["pr", "create", ...IN_REPO, "--draft", "--base", targetOf(name), "--head", name, ...text]);
}
