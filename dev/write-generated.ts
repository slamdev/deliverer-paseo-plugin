import { renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { worktree } from "./state-folder.ts";

/** Writes a file that Git ignores and the plugin's code imports. */
export function writeGenerated(file: string, content: unknown): void {
  // Renamed into place, because another throwaway Paseo or test run of this worktree may be reading it.
  const target = path.join(worktree, file);
  const unfinished = `${target}.${process.pid}`;
  writeFileSync(unfinished, JSON.stringify(content));
  renameSync(unfinished, target);
}
