import { type Reason, startRunRpc } from "../shared/run";
import { readBranches } from "./branches";
import { childWorkspaceReasons, NEW_WORK } from "./child-workspaces";
import { currentBranch } from "./git";
import type { Parts } from "./parts";
import { FORMAT, type StoredRun } from "./run-store";
import { rowsFor } from "./settings-rows";
import { keepTriedSkills, readOwnSkills } from "./skills";
import { createAgent, newAgent } from "./start-agents";
import { defaultBranchReasons, findReasons } from "./start-checks";

const HAS_A_RUN: Reason = {
  title: "This workspace already has a run",
  detail: NEW_WORK,
  inSettings: false,
};

const changedBranch = (from: string | null, to: string | null): Reason => ({
  title: "The branch has changed during the check",
  detail: `It was ${from ? `“${from}”` : "none"}, and is ${to ? `“${to}”` : "none"} now. Start the run again if that is right.`,
  inSettings: false,
});

export function handleStartRun(parts: Parts): void {
  const { server, runs, copies, settings } = parts;
  // One start at a time, because another one can be for the same folder.
  let last = Promise.resolve<unknown>(undefined);
  function inTurn<Value>(start: () => Promise<Value>): Promise<Value> {
    const next = last.then(start);
    last = next.catch(() => {});
    return next;
  }
  server.handle(startRunRpc, async ({ workspaceId, work }) => {
    const stored = await settings.read();
    // Not the caller's client, which ends with this call.
    const { paseo } = server;
    const source = stored.status === "ready" ? stored.values.skillsDirectory : null;
    // Read once, so that what was checked is what the run gets.
    const own = source === null ? null : { directory: source, ...readOwnSkills(source) };
    const checked = await findReasons(paseo, workspaceId, stored, own?.reasons ?? []);
    // That can take half a minute, in which another run can start or the branch can change.
    return inTurn(async () => {
      const directory = (await paseo.workspaces.ref(workspaceId).refresh())?.workspaceDirectory;
      const branch = directory ? await currentBranch(directory) : null;
      const branches = directory && branch ? await readBranches(directory) : null;
      const current = branch === null ? undefined : branches?.get(branch);
      // Paseo renames the branch of a new worktree in the background. While a branch has the old name, this is another one.
      const isRenamed =
        checked.branch !== null &&
        !branches?.has(checked.branch) &&
        (current?.renamedFrom.has(checked.branch) ?? false);
      const startedOn = isRenamed ? branch : checked.branch;
      const reasons = [
        ...(await childWorkspaceReasons(paseo, runs, workspaceId)),
        ...checked.reasons,
        ...defaultBranchReasons(startedOn, checked.defaults),
        ...(directory && branch !== startedOn ? [changedBranch(startedOn, branch)] : []),
      ];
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
        ...(current?.created && { branchCreated: current.created }),
        agents: [agent],
      };
      runs.add(run);
      createAgent(parts, run, agent, rows);
      return { reasons: [] };
    });
  });
}
