import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PluginAccount, PluginServerContext } from "@getpaseo/plugin/server";
import type { Answer } from "../shared/questions";
import { followQueue } from "./agent-queue";
import { openAnswer } from "./open-answers";
import {
  findAnyAgent,
  isStageAgent,
  type Outgoing,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  withChildren,
} from "./run-store";
import type { Turns } from "./turns";

type Paseo = PluginServerContext["paseo"];

// Marks the plugin's own messages, which Paseo tells of like the human's.
const OWN = "deliverer-";

// Whether another plugin sent it, by the ID that Paseo gives the account of a plugin. That the account is marked as a
// service doesn't tell: so are those of Paseo's schedules and of Paseo itself.
export const isOtherPlugin = ({ id }: PluginAccount) => id.startsWith("plugin:") && id !== "plugin:deliverer";

// What a message about a question round changes there.
interface AboutRound {
  // The round that is sent with it.
  sentRound?: string;
  // The answer that is changed with it.
  changed?: NonNullable<Outgoing["before"]["changed"]>;
}

interface Options extends AboutRound {
  // Whose client sends it, which Paseo shows as its author. The plugin's own, unless given.
  paseo?: Paseo;
  // What else changes about the agent with the message. Stays if that doesn't arrive.
  note?: (agent: StoredAgent | StoredChild) => void;
}

export interface Messages {
  // Sends an agent a message of the plugin, and stores in one step what follows from it. Rejects if it doesn't arrive.
  // One that is under way when the plugin stops is sent again at its next start.
  send(agentId: string, text: string, options?: Options): Promise<void>;
  // Sends again what was cut off. Never rejects.
  sendAgain(agentId: string): Promise<void>;
}

// What the human reads, and the agent when the run is continued. Any later message brings the held one along.
const HELD = "Paseo could not open this agent for its last message, and hands that on with the next one";

function setAnswer(agent: StoredAgent, { roundId, question }: AboutAnswer, answer: Answer): void {
  const round = agent.rounds.find(({ id }) => id === roundId);
  if (round) round.answers[question] = answer;
}

type AboutAnswer = Pick<NonNullable<AboutRound["changed"]>, "roundId" | "question">;

const isSameAnswer = (one: AboutAnswer, other: AboutAnswer | undefined) =>
  one.roundId === other?.roundId && one.question === other.question;

// Takes back what a message changed that didn't arrive, and nothing that another one has changed since.
function takeBack(agent: StoredAgent, { sentRound, ofItsAgents, changed }: Outgoing["before"]): void {
  for (const round of agent.rounds) if (round.id === sentRound) round.sent = false;
  if (ofItsAgents) agent.ofItsAgents = ofItsAgents;
  if (!changed) return;
  const later = agent.sending?.find(({ before }) => isSameAnswer(changed, before.changed))?.before.changed;
  if (later) {
    // That one replaces what the agent was last told.
    later.from = changed.from;
    return;
  }
  const now = agent.rounds.find(({ id }) => id === changed.roundId)?.answers[changed.question];
  if (isDeepStrictEqual(now, changed.to)) setAnswer(agent, changed, changed.from);
}

export function openMessages(own: Paseo, runs: RunStore): Messages {
  // Paseo confirms a message once it has it. When it then can't open the agent, it only logs that.
  function followUntilRead(agentId: string, messageId: string): void {
    followQueue(
      own,
      agentId,
      ({ id }) => id === messageId,
      ([item]) => {
        if (item && !item.held) return false;
        if (item) {
          runs.changeAnyAgent(agentId, (agent, run) => {
            if (!agent.inTurn && !run.stopped) agent.lastTurn ??= { kind: "failed", message: HELD };
          });
        }
        return true;
      },
    );
  }

  async function sendWith(paseo: Paseo, agentId: string, { id, text }: Outgoing): Promise<void> {
    // Paseo stops a turn that still runs otherwise.
    const send = (client: Paseo) =>
      client.agents.ref(agentId).send(text, { messageId: id, activeTurnBehavior: "queue" });
    try {
      await send(paseo);
    } catch (error) {
      if (paseo === own) throw error;
      // The client of a call ends after 30 seconds, and Paseo can still have taken the message. It takes an ID only once.
      await send(own);
    }
  }

  async function deliver(paseo: Paseo, agentId: string, message: Outgoing): Promise<void> {
    const { id } = message;
    let failure: { error: unknown } | null = null;
    try {
      await sendWith(paseo, agentId, message);
    } catch (error) {
      failure = { error };
    }
    runs.changeAnyAgent(agentId, (agent) => {
      const sent = agent.sending?.find((other) => other.id === id);
      agent.sending = agent.sending?.filter((other) => other !== sent);
      if (agent.sending?.length === 0) delete agent.sending;
      if (!failure || !sent) return;
      const { lastTurn, byHuman } = sent.before;
      agent.lastTurn ??= lastTurn;
      agent.byHuman ??= byHuman;
      if (!isStageAgent(agent)) return;
      // No turn begins with this message.
      if (agent.openAnswer && agent.byHuman !== "next turn") agent.openAnswer = "last turn";
      takeBack(agent, sent.before);
    });
    if (failure) throw failure.error;
    followUntilRead(agentId, id);
  }

  // One that was held before the plugin stopped.
  for (const { id, created, inTurn, lastTurn, sending } of runs
    .all()
    .flatMap((run) => run.agents.flatMap(withChildren))) {
    if (!created || inTurn || lastTurn || sending) continue;
    followQueue(
      own,
      id,
      (item) => item.id.startsWith(OWN),
      ([item]) => {
        if (item) followUntilRead(id, item.id);
        return true;
      },
    );
  }

  return {
    async send(agentId, text, { paseo = own, sentRound, changed, note } = {}) {
      const message: Outgoing = {
        id: `${OWN}${randomUUID()}`,
        text,
        before: { ...(sentRound && { sentRound }), ...(changed && { changed }) },
      };
      runs.changeAnyAgent(agentId, (agent) => {
        if (isStageAgent(agent)) {
          for (const round of agent.rounds) if (round.id === sentRound) round.sent = true;
          if (sentRound && agent.ofItsAgents) {
            message.before.ofItsAgents = agent.ofItsAgents;
            delete agent.ofItsAgents;
          }
          if (changed) setAnswer(agent, changed, changed.to);
        }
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

// How long after it left the queue a message begins its turn at the latest.
const TURN_BEGINS_WITHIN_MS = 2_000;

// Notes what the human writes to an agent of a run. Paseo waits for this before it hands the message on, and would lose
// it in a turn that is being cancelled.
export function noteMessages(
  server: PluginServerContext,
  runs: RunStore,
  whenNotBeingStopped: (agentId: string) => Promise<void>,
  turns: Turns,
): void {
  // The human can cancel or edit a message that waits for the end of a turn, or have it put into that turn. Then no turn
  // begins with it.
  function followUntilTurn(agentId: string): void {
    const drop = () => {
      const { byHuman, sending } = findAnyAgent(runs.findByAgent(agentId), agentId) ?? {};
      if (byHuman !== "next turn") return;
      runs.changeAnyAgent(agentId, (agent) => {
        delete agent.byHuman;
        if (isStageAgent(agent) && agent.openAnswer && !sending) agent.openAnswer = "last turn";
      });
    };
    followQueue(
      server.paseo,
      agentId,
      ({ id, sender }) => sender.kind === "user" && !id.startsWith(OWN),
      (waiting) => {
        if (waiting.length > 0) return false;
        setTimeout(() => {
          try {
            drop();
          } catch (error) {
            console.error(`Could not note that a message to agent ${agentId} is gone:`, error);
          }
        }, TURN_BEGINS_WITHIN_MS).unref();
        return true;
      },
    );
  }
  for (const { id, byHuman } of runs.all().flatMap((run) => run.agents.flatMap(withChildren))) {
    if (byHuman === "next turn") followUntilTurn(id);
  }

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
        turns.expectOneMore(agent.id);
        return;
      }
      current.byHuman = "next turn";
      openAnswer(current, "next turn");
      if (source === "queue") followUntilTurn(agent.id);
    });
  });
}
