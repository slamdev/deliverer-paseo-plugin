import type { PluginServerContext } from "@getpaseo/plugin/server";
import { retryRpc } from "../shared/run";
import type { Dismiss } from "./dismiss";
import { findAgent, type RunStore, type StoredAgent } from "./run-store";
import { type Moving, newAgent } from "./runs";
import { keepTriedSkills, type SkillCopies } from "./skills";

const GONE = { refused: "The run no longer waits for this agent, so it can't be replaced." };

// Whether a fresh agent can take its place. The run has moved on from one that has reported, or is about to.
export const canBeReplaced = ({ report, dismissed, finished }: StoredAgent) => !report && !dismissed && !finished;

export function retryAgents(
  server: PluginServerContext,
  runs: RunStore,
  copies: SkillCopies,
  moving: Moving,
  dismiss: Dismiss,
): void {
  server.handle(retryRpc, async ({ agentId }) => {
    const run = runs.findByAgent(agentId);
    const old = findAgent(run, agentId);
    if (!run || !old || !canBeReplaced(old)) return GONE;
    const { workspaceId } = run;
    const fresh: StoredAgent = {
      ...newAgent(old.stage, run.skills ?? keepTriedSkills(copies), old.ticket),
      replaces: agentId,
    };
    dismiss({
      workspaceId,
      agentIds: [agentId],
      why: "replaced",
      edit: (current) => {
        current.agents.push(fresh);
      },
      goOn: () => moving.startAgain(workspaceId, fresh.id),
    });
    return { refused: null };
  });
}
