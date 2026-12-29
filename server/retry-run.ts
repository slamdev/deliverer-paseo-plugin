import type { PluginServerContext } from "@getpaseo/plugin/server";
import { retryRpc } from "../shared/run";
import { whyNotContinued } from "./child-workspaces";
import type { Dismiss } from "./dismiss";
import type { Moving } from "./move-on";
import { findFault, issueKey } from "./references";
import { findAgent, type RunStore, type StoredAgent, type StoredRun } from "./run-store";
import { newAgent } from "./start-agents";
import { keepTriedSkills, type SkillCopies } from "./skills";
import { findStage, type Input } from "./stages";

const GONE = { refused: "The run no longer waits for this agent, so it can't be replaced." };

// Whether a fresh agent can take its place. The run has moved on from one that has reported, or is about to.
export const canBeReplaced = ({ report, dismissed, finished }: StoredAgent) => !report && !dismissed && !finished;

// What is wrong with one of the corrections, in words for the human.
async function whyNot(run: StoredRun, replaced: StoredAgent, corrected: Input[]): Promise<string | null> {
  const others = run.agents.filter(({ id, report, dismissed }) => id !== replaced.id && !report && !dismissed);
  const taken = [...(run.waitingTickets ?? []), ...others.map(({ ticket }) => ticket)];
  const twice = corrected.find(
    ({ id, value }) =>
      id === "ticket" && taken.some((ticket) => ticket && issueKey(ticket.reference) === issueKey(value)),
  );
  if (twice) return `Another agent of this run works on ${twice.value} or will do so.`;
  // Only what an agent has reported can be corrected, and with the first report the folder is known.
  return run.root === undefined ? null : findFault(corrected, run.root);
}

export function retryAgents(
  server: PluginServerContext,
  runs: RunStore,
  copies: SkillCopies,
  moving: Moving,
  dismiss: Dismiss,
): void {
  function find(agentId: string) {
    const run = runs.findByAgent(agentId);
    const replaced = findAgent(run, agentId);
    return run && replaced && canBeReplaced(replaced) ? { run, replaced } : null;
  }

  server.handle(retryRpc, async ({ agentId, withAnswers, corrections }) => {
    const before = find(agentId);
    if (!before) return GONE;
    const corrected = findStage(before.replaced)
      .inputs(before.run, before.replaced)
      .flatMap((input) => {
        const value = corrections.find(({ id }) => id === input.id)?.value.trim();
        return value === undefined || value === input.value ? [] : [{ ...input, value }];
      });
    const fault = await whyNot(before.run, before.replaced, corrected);
    if (fault !== null) return { refused: fault };
    // The run is continued with it.
    const refused = before.run.stopped ? await whyNotContinued(server.paseo, runs, before.run.workspaceId) : null;
    if (refused !== null) return { refused };
    // Anew, because it can have reported or been replaced meanwhile. Nothing waits from here on.
    const found = find(agentId);
    if (!found) return GONE;
    const { run, replaced } = found;
    const fresh: StoredAgent = {
      ...newAgent(replaced.stage, run.skills ?? keepTriedSkills(copies), replaced.ticket && { ...replaced.ticket }),
      replaces: agentId,
      ...(withAnswers && { withAnswers }),
    };
    dismiss({
      workspaceId: run.workspaceId,
      agentIds: [agentId],
      why: "replaced",
      edit: (current) => {
        current.agents.push(fresh);
        for (const { correct, value } of corrected) correct(current, fresh, value);
      },
      goOn: () => moving.startAgain(run.workspaceId, fresh.id),
    });
    return { refused: null };
  });
}
