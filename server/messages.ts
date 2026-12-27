import { randomUUID } from "node:crypto";
import type { PluginAccount, PluginServerContext } from "@getpaseo/plugin/server";
import { openAnswer } from "./open-answers";
import {
  isStageAgent,
  type Outgoing,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  withChildren,
} from "./run-store";

type Paseo = PluginServerContext["paseo"];

// Marks the plugin's own messages, which Paseo tells of like the human's.
const OWN = "deliverer-";

// Whether another plugin sent it, by the ID that Paseo gives the account of a plugin. That the account is marked as a
// service doesn't tell: so are those of Paseo's schedules and of Paseo itself.
export const isOtherPlugin = ({ id }: PluginAccount) => id.startsWith("plugin:") && id !== "plugin:deliverer";

interface Options {
  // Whose client sends it, which Paseo shows as its author. The plugin's own, unless given.
  paseo?: Paseo;
  // The question round that the message is about.
  roundId?: string;
  // What else changes about the agent with the message. Stays if that doesn't arrive, except in the round.
  note?: (agent: StoredAgent | StoredChild) => void;
}

export interface Messages {
  // Sends an agent a message of the plugin, and stores in one step what follows from it. Rejects if it doesn't arrive.
  // One that is under way when the plugin stops is sent again at its next start.
  send(agentId: string, text: string, options?: Options): Promise<void>;
  // Sends again what was cut off. Never rejects.
  sendAgain(agentId: string): Promise<void>;
}

export function openMessages(own: Paseo, runs: RunStore): Messages {
  async function deliver(paseo: Paseo, agentId: string, { id, text }: Outgoing): Promise<void> {
    let failure: { error: unknown } | null = null;
    try {
      // Paseo stops a turn that still runs otherwise.
      await paseo.agents.ref(agentId).send(text, { messageId: id, activeTurnBehavior: "queue" });
    } catch (error) {
      failure = { error };
    }
    runs.changeAnyAgent(agentId, (agent) => {
      const sent = agent.sending?.find((message) => message.id === id);
      agent.sending = agent.sending?.filter((message) => message !== sent);
      if (agent.sending?.length === 0) delete agent.sending;
      if (!failure || !sent) return;
      const { lastTurn, byHuman, round } = sent.before;
      agent.lastTurn ??= lastTurn;
      agent.byHuman ??= byHuman;
      // No turn begins with this message.
      if (isStageAgent(agent) && agent.openAnswer && agent.byHuman !== "next turn") agent.openAnswer = "last turn";
      if (isStageAgent(agent)) agent.rounds = agent.rounds.map((one) => (one.id === round?.id ? round : one));
    });
    if (failure) throw failure.error;
  }

  return {
    async send(agentId, text, { paseo = own, roundId, note } = {}) {
      const message: Outgoing = { id: `${OWN}${randomUUID()}`, text, before: {} };
      runs.changeAnyAgent(agentId, (agent) => {
        const round = isStageAgent(agent) ? agent.rounds.find(({ id }) => id === roundId) : undefined;
        message.before.round = structuredClone(round);
        note?.(agent);
        if (isStageAgent(agent) && agent.openAnswer) agent.openAnswer = "next turn";
        message.before.lastTurn = agent.lastTurn;
        message.before.byHuman = agent.byHuman;
        // Its state follows from its next turn from now on, although that begins a moment later.
        delete agent.lastTurn;
        delete agent.byHuman;
        agent.sending = [...(agent.sending ?? []), message];
      });
      await deliver(paseo, agentId, message);
    },
    async sendAgain(agentId) {
      const agents = runs.findByAgent(agentId)?.agents.flatMap(withChildren);
      for (const message of agents?.find(({ id }) => id === agentId)?.sending ?? []) {
        await deliver(own, agentId, message).catch((error: unknown) =>
          console.error(`A message did not reach agent ${agentId}:`, error),
        );
      }
    },
  };
}

// Notes what the human writes to an agent of a run. Paseo waits for this before it hands the message on, and would lose
// it in a turn that is being cancelled.
export function noteMessages(
  server: PluginServerContext,
  runs: RunStore,
  whenNotBeingStopped: (agentId: string) => Promise<void>,
): void {
  server.addHook("agent.message.before", async ({ request }, { account }) => {
    const { agent, source, messageId, activeTurnBehavior } = request;
    if (source === "agent" || messageId?.startsWith(OWN) || isOtherPlugin(account)) return;
    await whenNotBeingStopped(agent.id);
    runs.changeAnyAgent(agent.id, (current) => {
      // That is its first prompt, which comes from the plugin without a mark.
      if (!current.created) return;
      if (isStageAgent(current)) current.reminded = false;
      // Paseo puts such a message into the turn that runs, so no turn begins with it.
      if (current.inTurn && activeTurnBehavior === "steer") {
        openAnswer(current, "last turn");
        return;
      }
      current.byHuman = "next turn";
      openAnswer(current, "next turn");
    });
  });
}
