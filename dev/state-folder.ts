import { createHash } from "node:crypto";
import path from "node:path";

export const worktree = path.resolve(import.meta.dirname, "..");

/**
 * Where the throwaway Paseo of this name in this worktree keeps everything it writes.
 *
 * Outside the worktree, because npm, Git and Node look in the parent folders, and an agent's command would find the
 * plugin there. Right under /tmp and without the name in it, because a Unix socket path may hold about 104 bytes, and
 * those of Paseo and the browser are in here.
 */
export function stateFolderOf(instance: string): string {
  const id = createHash("sha256").update(`${worktree}\n${instance}`).digest("hex").slice(0, 12);
  return `/tmp/paseo-dev-${id}`;
}
