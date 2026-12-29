import type { PluginServerContext } from "@getpaseo/plugin/server";
import { followMessage, type Left } from "./agent-queue";
import { agentText } from "./agent-texts";
import { isOwn, ownId, readChat } from "./chat";
import { openAnswer } from "./open-answers";
import {
  findAgent,
  findAnyAgent,
  findStageAgent,
  isHalted,
  isStageAgent,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  withChildren,
} from "./run-store";
import type { Stopping } from "./stop-run";
import { isPlugin } from "./turns";

type AnyAgent = StoredAgent | StoredChild;

// Paseo allows a start of an agent two minutes. Some messages never get a turn, such as a command that the provider runs
// beside the one that runs.
const TURN_BEGINS_WITHIN_MS = 150_000;

/** Notes that something the human wrote no longer waits for a turn. Returns whether it did. */
export function takeOff(agent: AnyAgent, messageId: string): boolean {
  const left = agent.humanWrote?.filter(({ id }) => id !== messageId);
  const waited = left?.length !== agent.humanWrote?.length;
  if (left?.length) agent.humanWrote = left;
  else delete agent.humanWrote;
  return waited;
}

// Notes what the human writes to an agent of a run. Paseo waits for this before it hands the message on, and would lose
// it in a turn that is being cancelled. `onAnswer` is called when a turn has begun that answers the human.
export function noteHumanMessages(
  server: PluginServerContext,
  runs: RunStore,
  { whenNotBeingStopped, stopUnlessAnswering }: Pick<Stopping, "whenNotBeingStopped" | "stopUnlessAnswering">,
  onAnswer: (agentId: string) => void,
): void {
  const { paseo } = server;

  function noteLeft(agentId: string, messageId: string, how: Left): void {
    const run = runs.findByAgent(agentId);
    if (!findAnyAgent(run, agentId)?.humanWrote?.some(({ id }) => id === messageId)) return;
    runs.changeAnyAgent(agentId, (agent, current) => {
      takeOff(agent, messageId);
      const stageAgent = findStageAgent(current, agentId);
      // In a stopped run, a turn goes on only for the human.
      if (how === "began a turn" || (how === "joined a turn" && stageAgent && isHalted(current, stageAgent))) {
        agent.byHuman = true;
      }
      if (how === "joined a turn") agent.heard = true;
    });
    // A turn that began meanwhile was left alone, because it could have been the answer.
    stopUnlessAnswering(agentId);
  }

  const follow = (agentId: string, messageId: string, isQueued: boolean) =>
    followMessage(paseo, agentId, messageId, { isQueued, onLeft: (how) => noteLeft(agentId, messageId, how) });

  function expectTurn(agentId: string, messageId: string): void {
    setTimeout(() => {
      try {
        noteLeft(agentId, messageId, "gone");
      } catch (error) {
        console.error(`Could not note that no turn began for a message to agent ${agentId}:`, error);
      }
    }, TURN_BEGINS_WITHIN_MS).unref();
  }

  // What has become of them while the plugin was away. A turn that is still about to begin tells itself whose it is.
  async function lookFor(agentId: string, messageId: string): Promise<void> {
    const { has } = await readChat(paseo, agentId);
    noteLeft(agentId, messageId, has(messageId) ? "began a turn" : "gone");
  }
  for (const { id: agentId, humanWrote = [] } of runs.all().flatMap((run) => run.agents.flatMap(withChildren))) {
    for (const { id, how } of humanWrote) {
      if (how === "queued") follow(agentId, id, true);
      else {
        lookFor(agentId, id).catch((error: unknown) => {
          console.error(`Could not read the chat of agent ${agentId}:`, error);
          expectTurn(agentId, id);
        });
      }
    }
  }

  // One that the run no longer waits for hears so once, in the turn that answers the human. Claude takes it in at its next
  // step, or begins one more turn for it.
  server.addHook("agent.turn.before", async ({ agent: { id } }) => {
    const { dismissed, knowsDismissed, byHuman } = findAgent(runs.findByAgent(id), id) ?? {};
    if (!byHuman) return;
    onAnswer(id);
    if (!dismissed || knowsDismissed) return;
    const note = (knows: boolean) =>
      runs.changeAgent(id, (agent) => {
        agent.knowsDismissed = knows;
        if (knows) agent.heard = true;
      });
    note(true);
    const text = agentText("messages/dismissed", { isReplaced: dismissed === "replaced" });
    try {
      const options = { messageId: ownId("other", crypto.randomUUID()), activeTurnBehavior: "steer" as const };
      await paseo.agents.ref(id).send(text, options);
    } catch (error) {
      note(false);
      throw error;
    }
  });

  server.addHook("agent.message.before", async ({ request }, { account }) => {
    const { agent, source, messageId, activeTurnBehavior } = request;
    // The human's own client sends their answers from the Run tab too.
    if (source === "agent" || isOwn(messageId) || isPlugin(account)) return;
    await whenNotBeingStopped(agent.id);
    const known = findAnyAgent(runs.findByAgent(agent.id), agent.id);
    if (!known) return;
    const joins = known.inTurn && activeTurnBehavior === "steer" && source === "user";
    const id = messageId ?? crypto.randomUUID();
    const how = source === "queue" ? "queued" : activeTurnBehavior === "steer" ? "steer" : "direct";
    runs.changeAnyAgent(agent.id, (current) => {
      if (isStageAgent(current)) current.reminded = false;
      openAnswer(current);
      if (joins) current.heard = true;
      else current.humanWrote = [...(current.humanWrote ?? []), { id, how }];
    });
    if (how === "queued") follow(agent.id, id, false);
    else if (!joins) expectTurn(agent.id, id);
  });
}
