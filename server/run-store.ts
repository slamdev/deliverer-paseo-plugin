import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { routeSchema } from "../shared/run";
import { type StageId, STAGE_NAMES } from "../shared/stages";

// Loose, so that a field which only a newer version of the plugin knows survives when this one writes the run.
const storedRunSchema = z.looseObject({
  format: z.literal(1),
  workspaceId: z.string(),
  route: routeSchema,
  work: z.string(),
  // Stage agents, in the order they were started. A stage without one has not started.
  agents: z.array(
    z.looseObject({
      id: z.string(),
      stage: z.enum(Object.keys(STAGE_NAMES) as [StageId, ...StageId[]]),
      // Why it could not be started.
      error: z.string().optional(),
    }),
  ),
});

export type StoredRun = z.infer<typeof storedRunSchema>;

export interface RunStore {
  // By its workspace, because a workspace has one run at most.
  get(workspaceId: string): StoredRun | undefined;
  findByAgent(agentId: string): StoredRun | undefined;
  add(run: StoredRun): void;
  // Stores what `edit` does to the run, and returns the run after it. `edit` cannot wait, so no other change comes in
  // between.
  change(workspaceId: string, edit: (run: StoredRun) => void): StoredRun;
  // Calls back after every change that is stored.
  subscribe(listener: (workspaceId: string) => void): () => void;
}

export function openRunStore(dataDir: string): RunStore {
  const folder = path.join(dataDir, "runs");
  mkdirSync(folder, { recursive: true });
  const listeners = new Set<(workspaceId: string) => void>();
  const runs = new Map<string, StoredRun>();
  for (const name of readdirSync(folder).filter((file) => file.endsWith(".json"))) {
    const file = path.join(folder, name);
    const { data, error } = storedRunSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    // The plugin doesn't start then, so that nothing writes over the file.
    if (error) throw new Error(`Cannot read the run in ${file}: ${error.message}`);
    runs.set(data.workspaceId, data);
  }

  function save(run: StoredRun): void {
    const file = path.join(folder, `${encodeURIComponent(run.workspaceId)}.json`);
    // Renamed into place, so that a crash leaves the old file or the new one, and never half of one.
    writeFileSync(`${file}.new`, JSON.stringify(run, null, 2));
    renameSync(`${file}.new`, file);
    runs.set(run.workspaceId, run);
    for (const listener of listeners) listener(run.workspaceId);
  }

  return {
    get: (workspaceId) => runs.get(workspaceId),
    findByAgent: (agentId) => [...runs.values()].find(({ agents }) => agents.some(({ id }) => id === agentId)),
    add(run) {
      if (runs.has(run.workspaceId)) throw new Error(`Workspace ${run.workspaceId} already has a run`);
      save(run);
    },
    change(workspaceId, edit) {
      const run = structuredClone(runs.get(workspaceId));
      if (!run) throw new Error(`Workspace ${workspaceId} has no run`);
      edit(run);
      save(run);
      return run;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
