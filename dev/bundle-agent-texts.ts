// Imports only Node's own modules, also through other files: Paseo runs this in an installation from Git, which has no
// `node_modules`.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { worktree } from "./state-folder.ts";
import { writeGenerated } from "./write-generated.ts";

const folder = path.join(worktree, "agent-texts");

/** The text of this name, such as `messages/reminder`, without its frontmatter. */
export const readAgentText = (name: string): string =>
  readFileSync(path.join(folder, `${name}.md`), "utf8").replace(/^---\n.*?\n---\n+/s, "");

export function bundleAgentTexts(): void {
  const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".md"));
  const names = files.map((file) => file.slice(0, -".md".length)).toSorted();
  const texts = Object.fromEntries(names.map((name) => [name, readAgentText(name)]));
  writeGenerated("server/agent-texts.generated.json", texts);
}

if (import.meta.main) bundleAgentTexts();
