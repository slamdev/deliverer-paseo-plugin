import path from "node:path";

const instance = "e2e";

export const worktree = path.resolve(import.meta.dirname, "../..");
export const state = path.join(worktree, ".paseo-dev", instance);

// Arguments for Node that run a dev/paseo.ts command against the test run's own Paseo.
export function devPaseo(...command: string[]): string[] {
  return [path.join(worktree, "dev/paseo.ts"), "--instance", instance, ...command];
}
