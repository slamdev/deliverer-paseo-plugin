import { type Reason, startRunRpc } from "../shared/run";
import { childWorkspaceReasons, NEW_WORK } from "./child-workspaces";
import { currentBranch } from "./git";
import type { Parts } from "./parts";
import { FORMAT, type StoredRun } from "./run-store";
import { rowsFor } from "./settings-rows";
import { keepTriedSkills, readOwnSkills } from "./skills";
import { createAgent, newAgent } from "./start-agents";
import { findReasons } from "./start-checks";

const HAS_A_RUN: Reason = {
  title: "This workspace already has a run",
  detail: NEW_WORK,
  inSettings: false,
};

export function handleStartRun(parts: Parts): void {
  const { server, runs, copies, settings } = parts;
  server.handle(startRunRpc, async ({ workspaceId, work }) => {
    const stored = await settings.read();
    // Not the caller's client, which ends with this call.
    const { paseo } = server;
    const source = stored.status === "ready" ? stored.values.skillsDirectory : null;
    // Read once, so that what was checked is what the run gets.
    const own = source === null ? null : { directory: source, ...readOwnSkills(source) };
    const reasons = [
      ...(await childWorkspaceReasons(paseo, runs, workspaceId)),
      ...(await findReasons(paseo, workspaceId, stored, own?.reasons ?? [])),
    ];
    const directory = (await paseo.workspaces.ref(workspaceId).refresh())?.workspaceDirectory;
    const startedOn = directory && (await currentBranch(directory));
    // After everything that takes time, because another start can come in meanwhile.
    if (runs.get(workspaceId) || runs.unreadable.has(workspaceId)) return { reasons: [HAS_A_RUN] };
    const rows = rowsFor(stored, "refine");
    if (!rows || reasons.length > 0) return { reasons };
    const skills = own && { from: "directory" as const, directory: own.directory, copy: copies.keep(own.skills) };
    const agent = newAgent("refine", skills ?? keepTriedSkills(copies));
    const run: StoredRun = {
      format: FORMAT,
      workspaceId,
      work,
      ...(skills && { skills }),
      ...(startedOn && { startedOn }),
      agents: [agent],
    };
    runs.add(run);
    createAgent(parts, run, agent, rows);
    return { reasons: [] };
  });
}
