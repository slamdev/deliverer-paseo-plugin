import { type Reason, startRunRpc } from "../shared/run";
import { ROUTES } from "../shared/stages";
import { childWorkspaceReasons } from "./child-workspaces";
import type { Parts } from "./parts";
import { FORMAT, type StoredRun } from "./run-store";
import { rowsFor } from "./settings-rows";
import { keepTriedSkills, readOwnSkills } from "./skills";
import { createAgent, newAgent } from "./start-agents";
import { findReasons } from "./start-checks";

const HAS_A_RUN: Reason = {
  title: "This workspace already has a run",
  detail: "New work needs a new workspace.",
  inSettings: false,
};

export function handleStartRun(parts: Parts): void {
  const { server, runs, copies, settings } = parts;
  server.handle(startRunRpc, async ({ workspaceId, route, work }) => {
    const stored = await settings.read();
    // Not the caller's client, which ends with this call.
    const { paseo } = server;
    const directory = stored.status === "ready" ? stored.values.skillsDirectory : null;
    // Read once, so that what was checked is what the run gets.
    const own = directory === null ? null : { directory, ...readOwnSkills(directory) };
    const reasons = [
      ...(await childWorkspaceReasons(paseo, runs, workspaceId)),
      ...(await findReasons(paseo, workspaceId, route, stored, own?.reasons ?? [])),
    ];
    // After everything that takes time, because another start can come in meanwhile.
    if (runs.get(workspaceId) || runs.unreadable.has(workspaceId)) return { reasons: [HAS_A_RUN] };
    const stage = ROUTES[route][0];
    const rows = rowsFor(stored, stage);
    if (!rows || reasons.length > 0) return { reasons };
    const skills = own && { from: "directory" as const, directory: own.directory, copy: copies.keep(own.skills) };
    const agent = newAgent(stage, skills ?? keepTriedSkills(copies));
    const run: StoredRun = { format: FORMAT, workspaceId, route, work, ...(skills && { skills }), agents: [agent] };
    runs.add(run);
    createAgent(parts, run, agent, rows);
    return { reasons: [] };
  });
}
