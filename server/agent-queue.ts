import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readChat } from "./chat";

type Paseo = PluginServerContext["paseo"];
type Queue = Awaited<ReturnType<ReturnType<Paseo["agents"]["ref"]>["queue"]["list"]>>;

// Paseo tells the plugin of a message before it puts it into the queue, or doesn't take it after all.
const APPEARS_WITHIN_MS = 10_000;

// A message that the human takes out of the queue to send it at once can reach the chat a moment later.
const REACHES_CHAT_WITHIN_MS = 2_000;

// How a message left the queue: with a turn of its own, into the turn that ran, or not to its agent at all.
export type Left = "began a turn" | "joined a turn" | "gone";

interface Options {
  // Whether Paseo has already put it into the queue, so that it has left it if it isn't there.
  isQueued: boolean;
  // Called when Paseo holds it back until another message comes.
  onHeld?: () => void;
  onLeft: (how: Left) => void;
}

/** Follows a message to an agent until it has left the queue. */
export function followMessage(
  paseo: Paseo,
  agentId: string,
  messageId: string,
  { isQueued, onHeld, onLeft }: Options,
): void {
  let last: Queue["items"][number] | undefined;
  let isDone = false;
  let stop = () => {};

  const isInChat = async () => (await readChat(paseo, agentId)).has(messageId);

  async function findOut(): Promise<Left> {
    // Paseo takes a message out of the queue only once its turn has begun.
    if (last?.state === "dispatching") return "began a turn";
    // One that nobody saw waiting met an agent in no turn.
    const how = last ? "joined a turn" : "began a turn";
    if (await isInChat()) return how;
    await new Promise((resolve) => setTimeout(resolve, REACHES_CHAT_WITHIN_MS).unref());
    return (await isInChat()) ? how : "gone";
  }

  function finish(): void {
    if (isDone) return;
    isDone = true;
    clearTimeout(givesUp);
    stop();
    findOut()
      .catch((error: unknown): Left => {
        console.error(`Could not see where a message to agent ${agentId} went:`, error);
        return "began a turn";
      })
      .then(onLeft)
      .catch((error: unknown) => console.error(`Could not note that agent ${agentId} has a message:`, error));
  }

  const givesUp = setTimeout(() => {
    if (!last) finish();
  }, APPEARS_WITHIN_MS).unref();

  const look = ({ items }: Queue) => {
    if (isDone) return;
    const item = items.find(({ id }) => id === messageId);
    if (!item) {
      if (last || isQueued) finish();
      return;
    }
    if (item.held && !last?.held) onHeld?.();
    last = item;
  };
  stop = paseo.agents.ref(agentId).queue.subscribe(look, {
    onError: (error) => console.error(`Could not read the queue of agent ${agentId}:`, error),
  });
  // The listener can have been called at once.
  if (isDone) stop();
}
