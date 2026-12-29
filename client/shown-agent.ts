import { type PluginTab, useTabState } from "@getpaseo/plugin/client";
import { useState } from "react";
import { z } from "zod";
import type { AgentView, ChildView, RunView, StageView } from "../shared/run";
import { STATES } from "./state-words";

// The agent that the human opened, and whether its stage was over or it was replaced by then. `null` follows the run.
const openedSchema = z
  .object({ agentId: z.string(), earlier: z.boolean(), replaced: z.boolean().optional() })
  .nullable();

interface Shown {
  stage: StageView;
  agent: AgentView;
  // The child agent of `agent` whose chat is shown instead.
  child: ChildView | null;
  // The last stage that has started, and whom to show there.
  active: StageView;
  followed: AgentView;
  // Whether the human opened it, now or before the tab was last closed.
  opened: boolean;
  open: (agent: AgentView | ChildView) => void;
  // Shows what matters now, and moves on with the run from then on.
  follow: () => void;
}

export const needsHuman = ({ state }: AgentView | ChildView) => STATES[state].needsHuman;

const isReplaced = (found: { agent: AgentView } | null) => found?.agent.replaced ?? false;

// Whose chat the tab shows. `null` until the run has an agent.
export function useShownAgent({ stages }: RunView, tab: PluginTab): Shown | null {
  const [opened, setOpened] = useTabState(tab, openedSchema, null);
  const [lastId, setLastId] = useState<string>();
  const find = (agentId: string | undefined) => {
    for (const stage of stages) {
      for (const agent of stage.agents) {
        const child = agent.children.find(({ id }) => id === agentId) ?? null;
        if (child || agent.id === agentId) return { stage, agent, child };
      }
    }
    return null;
  };

  const active = stages.findLast(({ agents }) => agents.length > 0);
  if (!active) return null;
  const agents = active.agents.filter(({ replaced }) => !replaced);
  // Stays with the last one for as long as it can, because the human may be answering it.
  const last = agents.find(({ id }) => id === lastId);
  const followed =
    (last && needsHuman(last) && last) ||
    (agents.find(needsHuman) ?? last ?? agents.find(({ state }) => state === "running") ?? agents.at(-1));
  if (!followed) return null;

  const chosen = find(opened?.agentId);
  // What was opened in the active stage gives way once the run moves on, and an agent once another one takes its place.
  const stays =
    chosen !== null &&
    (opened?.earlier || chosen.stage === active) &&
    isReplaced(chosen) === (opened?.replaced ?? false);
  const { stage, agent, child } = stays ? chosen : { stage: active, agent: followed, child: null };
  if (agent.id !== lastId) setLastId(agent.id);
  return {
    stage,
    agent,
    child,
    active,
    followed,
    opened: stays,
    open({ id }) {
      const found = find(id);
      setOpened({ agentId: id, earlier: found?.stage !== active, replaced: isReplaced(found) });
    },
    follow: () => setOpened(null),
  };
}
