import { caughtStartsSubscription, type Reason, startRunRpc } from "../shared/run";
import { readBranches } from "./branches";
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
  const startRun = async ({ workspaceId, work }: { workspaceId: string; work: string }): Promise<{ reasons: Reason[] }> => {
    const stored = await settings.read();
    // Not the caller's client, which ends with this call.
    const { paseo } = server;
    const source = stored.status === "ready" ? stored.values.skillsDirectory : null;
    // Read once, so that what was checked is what the run gets.
    const own = source === null ? null : { directory: source, ...readOwnSkills(source) };
    const { branch: startedOn, reasons: found } = await findReasons(paseo, workspaceId, stored, own?.reasons ?? []);
    // That can take half a minute, in which another run can start or the branch can change.
    return inTurn(async () => {
      const directory = (await paseo.workspaces.ref(workspaceId).refresh())?.workspaceDirectory;
      const branch = directory ? await currentBranch(directory) : null;
      const branchCreated = directory && branch ? (await readBranches(directory)).get(branch)?.created : null;
      const reasons = [
        ...(await childWorkspaceReasons(paseo, runs, workspaceId)),
        ...found,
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
        ...(branchCreated && { branchCreated }),
        agents: [agent],
      };
      runs.add(run);
      createAgent(parts, run, agent, rows);
      return { reasons: [] };
    });
  };
  server.handle(startRunRpc, startRun);
  type Caught = { workspaceId: string; work: string; reasons: Reason[] | null };
  const listeners = new Set<(c: Caught) => void>();
  server.handle(caughtStartsSubscription, (_input, { push }) => {
    const send = (c: Caught) => void push(c).catch(console.error);
    listeners.add(send);
    return () => void listeners.delete(send);
  });
  server.addHook("workspace.create.before", async ({ request }) => {
    console.log("PROTO create", JSON.stringify(request).slice(0, 900));
    const prompt = request.firstAgentContext?.prompt;
    if (!prompt?.startsWith("/deliver ")) return undefined;
    const agent = (request as { agent?: { images?: unknown[]; attachments?: unknown[] } }).agent;
    const files = (agent?.images?.length ?? 0) + (agent?.attachments?.length ?? 0);
    return { ...request, metadata: { ...request.metadata, "deliverer.files": files }, firstAgentContext: { ...request.firstAgentContext, prompt: prompt.slice(9) } };
  });
  server.addHook("agent.message.before", async ({ request }) => {
    const work = /^\/deliver\s+([\s\S]+)$/.exec(request.text.trim())?.[1];
    const { workspaceId, id } = request.agent;
    if (!work || request.source === "agent" || !workspaceId) return undefined;
    const known = await server.paseo.agents.ref(id).refresh().catch(() => null);
    if (known) return undefined;
    const ws = await server.paseo.workspaces.ref(workspaceId).refresh();
    console.log("PROTO meta", JSON.stringify(ws?.metadata));
    if (ws?.metadata?.["deliverer.files"]) return { type: "deny", message: "/deliver takes no files. Remove them and send it again, then attach them in Refine's chat." };
    const tell = (reasons: Reason[] | null) => {
      console.log("PROTO tell", listeners.size, JSON.stringify(reasons));
      for (const listener of listeners) listener({ workspaceId, work, reasons });
    };
    tell(null);
    void startRun({ workspaceId, work }).then(({ reasons }) => tell(reasons));
    return { type: "deny", message: "The Deliverer tab has the run." };
  });
}
