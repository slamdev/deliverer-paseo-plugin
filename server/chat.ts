import type { PluginServerContext } from "@getpaseo/plugin/server";

type Paseo = PluginServerContext["paseo"];
type Entries = Awaited<ReturnType<ReturnType<Paseo["agents"]["ref"]>["timeline"]["refetch"]>>["entries"];
type Item = Entries[number]["item"];

// Marks the plugin's own messages, which Paseo tells of like the human's.
const OWN = "deliverer-";
export const isOwn = (messageId: string | undefined) => messageId?.startsWith(OWN) ?? false;

// What a message of the plugin is. The other ones hold nothing that the agent has to be told again.
const KINDS = { "first prompt": `${OWN}prompt-`, answers: `${OWN}answers-`, other: OWN };
export type Kind = keyof typeof KINDS;
export const ownId = (kind: Kind, id: string) => `${KINDS[kind]}${id}`;

// How Paseo's ids of the tool calls begin that hold a message of another agent, or news of Paseo itself.
const NOT_ITS_OWN = ["paseo-agent-message:", "paseo-change-request:", "paseo-system:"];

// How Paseo begins the text for the human that a turn has failed.
const FAILURE = "[System Error]";

function isWork(item: Item): boolean {
  if (item.type === "assistant_message") return !item.text.startsWith(FAILURE);
  if (item.type === "tool_call") return !NOT_ITS_OWN.some((start) => item.callId.startsWith(start));
  return item.type === "reasoning";
}

const idOf = (item: Item) => (item.type === "user_message" ? (item.clientMessageId ?? item.messageId) : undefined);

export interface Chat {
  // Whether the agent has said or done anything.
  hasWork: boolean;
  // Whether it was given its first prompt and has done nothing since.
  isPromptUnread: boolean;
  // What the human wrote or answered since it last did something. Claude forgets what is cut off just after it got it.
  unread: string[];
  has(messageId: string): boolean;
}

export async function readChat(paseo: Paseo, agentId: string): Promise<Chat> {
  const { entries } = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail" });
  const items = entries.map(({ item }) => item);
  const lastWork = items.findLastIndex(isWork);
  const since = items.slice(lastWork + 1);
  return {
    hasWork: lastWork >= 0,
    isPromptUnread: lastWork < 0 || since.some((item) => idOf(item)?.startsWith(KINDS["first prompt"])),
    unread: since.flatMap((item) => {
      const id = idOf(item);
      return item.type === "user_message" && (!isOwn(id) || id?.startsWith(KINDS.answers)) ? [item.text] : [];
    }),
    has: (messageId) => items.some((item) => idOf(item) === messageId),
  };
}
