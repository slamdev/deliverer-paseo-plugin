import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { RunStore, StoredAgent } from "./run-store";

// Marks the plugin's own messages, which Paseo tells of like the human's.
const OWN = "deliverer-";

// Sends an agent a message of the plugin. Rejects if it doesn't arrive.
export async function sendMessage(
  paseo: PluginServerContext["paseo"],
  runs: RunStore,
  agentId: string,
  text: string,
): Promise<void> {
  // Its state follows from its next turn from now on, although that begins a moment later.
  let earlier: Pick<StoredAgent, "lastTurn" | "byHuman"> = {};
  runs.changeAgent(agentId, (agent) => {
    earlier = { lastTurn: agent.lastTurn, byHuman: agent.byHuman };
    delete agent.lastTurn;
    delete agent.byHuman;
  });
  try {
    // Paseo stops a turn that still runs otherwise.
    const options = { messageId: `${OWN}${randomUUID()}`, activeTurnBehavior: "queue" } as const;
    await paseo.agents.ref(agentId).send(text, options);
  } catch (error) {
    runs.changeAgent(agentId, (agent) => {
      agent.lastTurn ??= earlier.lastTurn;
      agent.byHuman ??= earlier.byHuman;
    });
    throw error;
  }
}

// Notes what the human writes to an agent of a run. Paseo waits for this before it hands the message on, and would lose
// it in a turn that is being cancelled.
export function noteMessages(
  server: PluginServerContext,
  runs: RunStore,
  whenNotBeingStopped: (agentId: string) => Promise<void>,
): void {
  server.addHook("agent.message.before", async ({ request: { agent, source, messageId, activeTurnBehavior } }) => {
    if (source === "agent" || messageId?.startsWith(OWN)) return;
    await whenNotBeingStopped(agent.id);
    runs.changeAnyAgent(agent.id, (current) => {
      // That is its first prompt, which comes from the plugin without a mark.
      if (!current.created) return;
      if ("rounds" in current) current.reminded = false;
      // Paseo puts such a message into the turn that runs, so no turn begins with it.
      if (current.inTurn && activeTurnBehavior === "steer") return;
      current.byHuman = "next turn";
    });
  });
}
