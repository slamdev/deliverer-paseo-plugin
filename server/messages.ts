import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Answer } from "../shared/questions";
import { reasonOf } from "../shared/reason-of";
import { followMessage, type Left } from "./agent-queue";
import { type Kind, ownId } from "./chat";
import type { PaseoAgents } from "./paseo-agents";
import {
  findAnyAgent,
  hasMail,
  isStageAgent,
  type OfItsAgents,
  type Outgoing,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  withChildren,
} from "./run-store";
import { endElapsedTimeOfChild } from "./turns";

type Paseo = PluginServerContext["paseo"];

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
  // What it is, where the agent has to get it again if it is cut off before it has read it.
  kind?: Kind;
  // What it tells of the agent's own agents. That is kept for a later message if this one doesn't arrive.
  ofItsAgents?: OfItsAgents;
  // What else changes about the agent with the message. Stays if that doesn't arrive.
  note?: (agent: StoredAgent | StoredChild) => void;
}

export interface Messages {
  // Sends an agent a message of the plugin, and stores in one step what follows from it. Rejects if it doesn't arrive.
  // One that is under way when the plugin stops is sent again at its next start.
  send(agentId: string, text: string, options?: Options): Promise<void>;
  // Sends again what was cut off. Never rejects.
  sendAgain(agentId: string): Promise<void>;
  // Whether a message to the agent is waiting for Paseo's answer. One that was cut off is not, until it is sent again.
  isUnderWay(agentId: string): boolean;
}

// Whether Paseo has not confirmed a message to this agent yet.
export const isUnconfirmed = ({ sending = [] }: StoredAgent | StoredChild) => sending.some(({ waits }) => !waits);

// What Paseo answers while it stops. The next start of the plugin sends such a message again.
const SHUTTING_DOWN = ["Agent manager is shutting down", "Agent message delivery is closed"];

// Whether the client of a call has ended before Paseo's answer. Any other error is a refusal, for example by another
// plugin, which a second try through the plugin's own client could get around.
function hasEnded(error: unknown): boolean {
  if (error instanceof Error && "code" in error && error.code === "DAEMON_CONNECTION_LOST") return true;
  return /^Daemon client |^Transport not connected|timed out/.test(reasonOf(error));
}

function setAnswer(agent: StoredAgent, { roundId, question }: AboutAnswer, answer: Answer): void {
  const round = agent.rounds.find(({ id }) => id === roundId);
  if (round) round.answers[question] = answer;
}

type AboutAnswer = Pick<NonNullable<AboutRound["changed"]>, "roundId" | "question">;

const isSameAnswer = (one: AboutAnswer, other: AboutAnswer | undefined) =>
  one.roundId === other?.roundId && one.question === other.question;

// Takes back what a message changed that didn't arrive, and nothing that another one has changed since. `later` holds the
// messages that came after it.
function takeBack(agent: StoredAgent, { sentRound, changed }: Outgoing["before"], later: Outgoing[]): void {
  for (const round of agent.rounds) if (round.id === sentRound) round.sent = false;
  if (!changed) return;
  const next = later.find(({ before }) => isSameAnswer(changed, before.changed))?.before.changed;
  if (next) {
    // That one replaces what the agent was last told.
    next.from = changed.from;
    return;
  }
  const now = agent.rounds.find(({ id }) => id === changed.roundId)?.answers[changed.question];
  if (isDeepStrictEqual(now, changed.to)) setAnswer(agent, changed, changed.from);
}

function setSending(agent: StoredAgent | StoredChild, sending: Outgoing[]): void {
  if (sending.length > 0) agent.sending = sending;
  else delete agent.sending;
}

// Takes a message off the list of those that the agent has not got yet. If it never got it, all is as before the message.
function settle(agent: StoredAgent | StoredChild, messageId: string, arrived: boolean): void {
  const { sending = [] } = agent;
  const at = sending.findIndex(({ id }) => id === messageId);
  const message = sending[at];
  if (!message) return;
  setSending(agent, sending.toSpliced(at, 1));
  if (arrived) return;
  const { lastTurn, byHuman, ofItsAgents, openAnswer } = message.before;
  agent.lastTurn ??= lastTurn;
  agent.byHuman ??= byHuman;
  agent.ofItsAgents ??= ofItsAgents;
  // Another one can still let it carry on, unless Paseo holds that back.
  if (!agent.sending || agent.lastTurn?.code === "held") endElapsedTimeOfChild(agent);
  if (!isStageAgent(agent)) return;
  takeBack(agent, message.before, sending.slice(at + 1));
  if (!openAnswer && !agent.byHuman && !hasMail(agent)) delete agent.openAnswer;
}

// `moveOn` is called when a message has changed how the last turn of an agent counts, because its run can wait for that.
export function openMessages(
  own: Paseo,
  runs: RunStore,
  agents: PaseoAgents,
  moveOn: (agentId: string) => void,
): Messages {
  async function noteLeft(agentId: string, messageId: string, how: Left): Promise<void> {
    if (how !== "gone") {
      runs.changeAnyAgent(agentId, (agent) => settle(agent, messageId, true));
      return;
    }
    // Paseo empties the queue of an agent that is archived. Otherwise the human has taken the message back.
    const { isGone } = await agents.look(agentId);
    runs.changeAnyAgent(agentId, (agent) => {
      if (!isGone) return settle(agent, messageId, false);
      const message = agent.sending?.find(({ id }) => id === messageId);
      if (!message) return;
      // Paseo takes an id only once, and Continue sends it again.
      message.id = message.id.replace(/[\da-f]{8}-[\da-f-]{27}$/, randomUUID());
      delete message.waits;
      endElapsedTimeOfChild(agent);
    });
    if (!isGone) moveOn(agentId);
  }

  // Paseo confirms a message once it has it. When it then can't open the agent, it only logs that.
  function follow(agentId: string, messageId: string): void {
    followMessage(own, agentId, messageId, {
      isQueued: true,
      onHeld() {
        runs.changeAnyAgent(agentId, (agent, run) => {
          if (!agent.inTurn && !run.stopped) agent.lastTurn ??= { kind: "failed", code: "held" };
          // One that is still under way can let it carry on. In a stopped run, none does.
          if (run.stopped || !isUnconfirmed(agent)) endElapsedTimeOfChild(agent);
        });
        moveOn(agentId);
      },
      onLeft(how) {
        noteLeft(agentId, messageId, how).catch((error: unknown) =>
          console.error(`Could not note that a message to agent ${agentId} is gone:`, error),
        );
      },
    });
  }

  async function sendWith(paseo: Paseo, agentId: string, { id, text }: Outgoing): Promise<void> {
    // Paseo stops a turn that still runs otherwise.
    const send = (client: Paseo) =>
      client.agents.ref(agentId).send(text, { messageId: id, activeTurnBehavior: "queue" });
    try {
      await send(paseo);
    } catch (error) {
      if (paseo === own || !hasEnded(error)) throw error;
      // The client of a call ends after 30 seconds, and Paseo can still have taken the message. It takes an ID only once.
      await send(own);
    }
  }

  const underWay = new Set<string>();

  async function deliver(paseo: Paseo, agentId: string, message: Outgoing): Promise<void> {
    const { id } = message;
    underWay.add(id);
    try {
      await sendWith(paseo, agentId, message).finally(() => underWay.delete(id));
    } catch (error) {
      if (SHUTTING_DOWN.includes(reasonOf(error))) return;
      runs.changeAnyAgent(agentId, (agent) => settle(agent, id, false));
      moveOn(agentId);
      throw error;
    }
    runs.changeAnyAgent(agentId, (agent) => {
      const sent = agent.sending?.find((other) => other.id === id);
      if (sent) sent.waits = true;
    });
    // The agent can have been dismissed meanwhile.
    if (findAnyAgent(runs.findByAgent(agentId), agentId)?.sending) follow(agentId, id);
  }

  // Those that Paseo had when the plugin stopped.
  for (const { id: agentId, sending = [] } of runs.all().flatMap((run) => run.agents.flatMap(withChildren))) {
    for (const { id, waits } of sending) if (waits) follow(agentId, id);
  }

  return {
    async send(agentId, text, { paseo = own, kind = "other", sentRound, changed, ofItsAgents, note } = {}) {
      const message: Outgoing = {
        id: ownId(kind, randomUUID()),
        text,
        before: { ...(sentRound && { sentRound }), ...(changed && { changed }), ...(ofItsAgents && { ofItsAgents }) },
      };
      runs.changeAnyAgent(agentId, (agent) => {
        if (isStageAgent(agent)) {
          for (const round of agent.rounds) if (round.id === sentRound) round.sent = true;
          if (changed) setAnswer(agent, changed, changed.to);
          message.before.openAnswer = agent.openAnswer;
        }
        if (ofItsAgents) delete agent.ofItsAgents;
        note?.(agent);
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
      const { sending = [] } = findAnyAgent(runs.findByAgent(agentId), agentId) ?? {};
      for (const message of sending.filter(({ waits }) => !waits)) {
        await deliver(own, agentId, message).catch((error: unknown) =>
          console.error(`A message did not reach agent ${agentId}:`, error),
        );
      }
    },
    isUnderWay: (agentId) =>
      findAnyAgent(runs.findByAgent(agentId), agentId)?.sending?.some(({ id }) => underWay.has(id)) ?? false,
  };
}
