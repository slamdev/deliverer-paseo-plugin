import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Route } from "../../shared/stages.ts";
import { worktree } from "../state-folder.ts";
import { REPO } from "../test-repo.ts";
import { say } from "./notes.ts";
import type { Throwaway } from "./throwaway.ts";

const row = (model: string) => ({ provider: "claude", model, thinking: null, mode: "auto" });
export const ROWS = { default: row("claude-opus-5-6"), implementer: row("claude-sonnet-5-6") };

export type Rows = typeof ROWS;

export interface Sheet {
  // All of it, for the made-up human.
  text: string;
  // The command that submits the work of the route, word for word.
  command: string;
}

export function readSheet(route: Route): Sheet {
  const file = path.join(worktree, "docs/tech/whole-run-sheet.md");
  const text = readFileSync(file, "utf8");
  const command = new RegExp(`^> (/deliver ${route} .+)$`, "m").exec(text)?.[1];
  if (command === undefined) throw new Error(`${file} has no work for the route "${route}"`);
  return { text, command };
}

// In the throwaway's home, so that `down` deletes it.
const projectsOf = ({ folder }: Throwaway) => path.join(folder, "home/projects");

/** The folder of the run's clone of the test repository. */
export const cloneOf = (throwaway: Throwaway) => path.join(projectsOf(throwaway), path.basename(REPO));

/** Starts the throwaway Paseo, and returns the id of a workspace on a branch of the test repository's clone. */
export async function setUp(throwaway: Throwaway, name: string): Promise<string> {
  say("Starting the throwaway Paseo, with your Claude and GitHub logins");
  await throwaway.dev("up", "--with", "claude", "--github");

  // Where Paseo keeps what the plugin's settings screen saves.
  const settings = path.join(throwaway.folder, "paseo/plugin-settings/deliverer/settings.json");
  mkdirSync(path.dirname(settings), { recursive: true });
  writeFileSync(settings, JSON.stringify({ version: 1, values: { rows: ROWS } }));

  say(`Cloning ${REPO}`);
  const projects = projectsOf(throwaway);
  mkdirSync(projects, { recursive: true });
  await throwaway.cli("clone", REPO, "--protocol", "https", "--dir", projects);
  const source = ["--isolation", "worktree", "--path", cloneOf(throwaway)];
  const branch = ["--title", name, "--new-branch", name];
  const { workspaceId } = await throwaway.cli<{ workspaceId: string }>("workspace", "create", ...source, ...branch);
  return workspaceId;
}
