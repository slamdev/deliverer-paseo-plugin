import type { PluginServerContext } from "@getpaseo/plugin/server";

type Paseo = PluginServerContext["paseo"];
type Entries = Awaited<ReturnType<ReturnType<Paseo["agents"]["ref"]>["timeline"]["refetch"]>>["entries"];
type Entry = Entries[number];
type Item = Entry["item"];

// Marks the plugin's own messages, which Paseo tells of like the human's.
const OWN = "deliverer-";
export const isOwn = (messageId: string | undefined) => messageId?.startsWith(OWN) ?? false;

// What a message of the plugin is. The other ones hold nothing that the agent has to be told again.
const KINDS = { "first prompt": `${OWN}prompt-`, answers: `${OWN}answers-`, other: OWN };
export type Kind = keyof typeof KINDS;
export const ownId = (kind: Kind, id: string) => `${KINDS[kind]}${id}`;

// How the ids of the tool calls begin that hold a message of another agent, or news of Paseo or Claude's program.
const NOT_ITS_OWN = ["paseo-agent-message:", "paseo-change-request:", "paseo-system:", "task_notification_"];

// How Paseo begins the text for the human that a turn has failed.
const FAILURE = "[System Error]";

function isWork(item: Item): boolean {
  if (item.type === "assistant_message") return !item.text.startsWith(FAILURE);
  if (item.type === "tool_call") return !NOT_ITS_OWN.some((start) => item.callId.startsWith(start));
  return item.type === "reasoning";
}

// Whether the agent has read a message, going by what stands below it. One that comes into a turn is read only at the
// next step, and what the step before still says and does stands below it too. Only text or thoughts after a tool call
// tell of a next step, so that a message is rather repeated than lost.
function isRead(message: Entry, before: Entry[], after: Entry[]): boolean {
  const work = after.filter(({ item }) => isWork(item));
  const isOfItsTurn = ({ turnId }: Entry) => turnId === message.turnId;
  if (!before.some(isOfItsTurn) || !work.every(isOfItsTurn)) return work.length > 0;
  const firstCall = work.findIndex(({ item }) => item.type === "tool_call");
  return firstCall >= 0 && work.slice(firstCall).some(({ item }) => item.type !== "tool_call");
}

const idOf = (item: Item) => (item.type === "user_message" ? (item.clientMessageId ?? item.messageId) : undefined);

export interface Chat {
  // Whether the agent has said or done anything.
  hasWork: boolean;
  // Whether it was given its first prompt and has done nothing since.
  isPromptUnread: boolean;
  // What the human wrote or answered that it may not have read. Claude forgets what is cut off just after it got it.
  unread: string[];
  // Whether the human wrote in its last turn, or began that.
  isInReply: boolean;
  has(messageId: string): boolean;
}

export async function readChat(paseo: Paseo, agentId: string): Promise<Chat> {
  const { entries } = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail" });
  const items = entries.map(({ item }) => item);
  const lastWork = items.findLastIndex(isWork);
  const since = items.slice(lastWork + 1);
  // What Claude's program says of a command that was cut off belongs to none.
  const lastTurnId = entries.findLast(({ turnId }) => turnId)?.turnId;
  return {
    hasWork: lastWork >= 0,
    isPromptUnread: lastWork < 0 || since.some((item) => idOf(item)?.startsWith(KINDS["first prompt"])),
    unread: entries.flatMap((entry, index) => {
      const { item } = entry;
      const id = idOf(item);
      if (item.type !== "user_message" || (isOwn(id) && !id?.startsWith(KINDS.answers))) return [];
      return isRead(entry, entries.slice(0, index), entries.slice(index + 1)) ? [] : [item.text];
    }),
    isInReply: entries.some(
      ({ item, turnId }) => item.type === "user_message" && !isOwn(idOf(item)) && turnId === lastTurnId,
    ),
    has: (messageId) => items.some((item) => idOf(item) === messageId),
  };
}
