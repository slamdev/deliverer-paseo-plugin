// Imports only Node's own modules, also through other files: Paseo runs this in an installation from Git, which has no
// `node_modules`.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { worktree } from "./state-folder.ts";
import { writeGenerated } from "./write-generated.ts";

const folder = path.join(worktree, "agent-texts");

export const FRONTMATTER = /^---\n(.*?)\n---\n+/s;

/** The file of this name, such as `messages/reminder`, as it is. */
const readAgentTextFile = (name: string): string => readFileSync(path.join(folder, `${name}.md`), "utf8");

/** The text of this name, without its frontmatter. */
export const readAgentText = (name: string): string => readAgentTextFile(name).replace(FRONTMATTER, "");

function readAll(read: (name: string) => string): Record<string, string> {
  const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".md"));
  const names = files.map((file) => file.slice(0, -".md".length)).toSorted();
  return Object.fromEntries(names.map((name) => [name, read(name)]));
}

export const readAgentTextFiles = () => readAll(readAgentTextFile);

export function bundleAgentTexts(): void {
  writeGenerated("server/agent-texts.generated.json", readAll(readAgentText));
}

if (import.meta.main) bundleAgentTexts();
