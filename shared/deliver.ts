import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const USAGE = "/deliver <work>";
export const NO_WORK = `Say what to deliver: ${USAGE}`;

/** The work that the text of a message gives to `/deliver`: empty without any, and `undefined` for any other message. */
export function workOf(text: string): string | undefined {
  const command = /^\/deliver(?:\s+([\s\S]+))?$/.exec(text.trim());
  return command ? (command[1] ?? "") : undefined;
}

// Tells the app of a command that the human sent as the first message of a new workspace. It is told once, to whoever
// listens at that moment.
export const caughtCommandsSubscription = defineSubscription({
  name: "commands.caught",
  input: z.object({}),
  event: z.object({ workspaceId: z.string(), work: z.string() }),
});
