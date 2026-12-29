import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readChat } from "./chat";
import { findAgent, isHalted, type RunStore } from "./run-store";
import type { Starting } from "./start-agents";

export interface LostPrompts {
  // To be called when an agent's first turn has ended before its time. Notes whether that came before it had taken in its
  // first prompt. Later its chat no longer tells, because it can have answered something else since.
  look(agentId: string): void;
  // To be called when an agent has begun to answer the human. One that doesn't know its first prompt gets that after the
  // answer.
  repeat(agentId: string): void;
}

export function noteLostPrompts(
  paseo: PluginServerContext["paseo"],
  runs: RunStore,
  { promptAgain }: Pick<Starting, "promptAgain">,
): LostPrompts {
  async function look(agentId: string): Promise<void> {
    if (!runs.findByAgent(agentId)) return;
    const { isPromptUnread } = await readChat(paseo, agentId);
    if (!isPromptUnread) return;
    runs.changeAnyAgent(agentId, (agent) => {
      agent.promptLost = true;
    });
  }

  return {
    look(agentId) {
      look(agentId).catch((error: unknown) => console.error(`Could not read the chat of agent ${agentId}:`, error));
    },
    repeat(agentId) {
      const run = runs.findByAgent(agentId);
      const agent = findAgent(run, agentId);
      // In a stopped run, Continue does that.
      if (!run || !agent?.promptLost || agent.sending || isHalted(run, agent)) return;
      promptAgain(agentId, []).catch((error: unknown) =>
        console.error(`Could not repeat the first prompt of agent ${agentId}:`, error),
      );
    },
  };
}
