import type { PluginHookRequests, PluginServerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { caughtCommandsSubscription, NO_WORK, workOf } from "../shared/deliver";
import { isOwn } from "./chat";
import { isPlugin } from "./turns";

type Caught = z.input<typeof caughtCommandsSubscription.event>;
type FirstContext = NonNullable<PluginHookRequests["workspace.create.before"]["firstAgentContext"]>;
type Attachment = NonNullable<FirstContext["attachments"]>[number];

// In the metadata of a workspace that was created with the command as its first message.
const MARK = "deliverer.command";

// Paseo shows it in the draft chat, which the app closes when it starts the run. So the human reads it only where no app
// was told. At most 400 characters, or Paseo ignores the denial.
const DENIAL = "The run did not start. Send the command again to start it.";

// Paseo shows these on the New workspace screen, after words of its own. It keeps the text and the attachments there.
const NEEDS_PROJECT = "/deliver needs a project, because a run works in its Git repository. Choose one and send again.";
const TAKES_NO_FILES =
  "/deliver takes no files. Remove them, send again, and attach them in Refine's chat once the run has started.";

// Paseo attaches a PR also by itself, when it is picked as the starting point, and an issue or a PR whose link is typed.
// Once the human has removed one, neither its link nor its place as the starting point brings it back.
const TAKES_NO_LINKED =
  "/deliver takes no attached issues, PRs or chats. Remove them, put their links or what matters in them into the text, and send again. A PR you start from stays the starting point.";

// A file of the project comes as a text. So do another plugin's item and a forked chat, but with one of these fields.
function isFile(attachment: Attachment): boolean {
  if (attachment.type === "text") return !attachment.externalResource && !attachment.contextKind;
  return attachment.type === "uploaded_file";
}

// Paseo offers a plugin's slash commands only where a workspace exists, so on the New workspace screen `/deliver` arrives
// as the first message of an ordinary agent.
export function catchCommands(server: PluginServerContext): void {
  const apps = new Set<(caught: Caught) => void>();
  server.handle(caughtCommandsSubscription, (_, { push }) => {
    const tell = (caught: Caught) =>
      void push(caught).catch((error: unknown) => console.error("Could not tell the app of a command:", error));
    apps.add(tell);
    return () => void apps.delete(tell);
  });

  server.addHook("workspace.create.before", async ({ request }, { account, origin }) => {
    const { firstAgentContext, agent, source } = request;
    const work = workOf(firstAgentContext?.prompt ?? "");
    if (work === undefined || isPlugin(account) || origin.agentId) return;
    if (!work) throw new Error(NO_WORK);
    // The choice "No project". Paseo hides such a workspace from plugins, so the command could not be caught in it.
    if (source.kind === "managed_directory") throw new Error(NEEDS_PROJECT);
    const attachments = firstAgentContext?.attachments ?? [];
    if (agent?.images?.length || attachments.some(isFile)) throw new Error(TAKES_NO_FILES);
    if (attachments.length > 0) throw new Error(TAKES_NO_LINKED);
    return {
      ...request,
      metadata: { ...request.metadata, [MARK]: true },
      // Paseo names the workspace after this. The agent's prompt is another field.
      firstAgentContext: { ...firstAgentContext, prompt: work },
    };
  });

  // When this throws, Paseo hands the message to the agent.
  server.addHook("agent.message.before", async ({ request }, { account }) => {
    const { agent, text, source, messageId } = request;
    const work = workOf(text);
    if (!work || !agent.workspaceId) return;
    const workspace = server.paseo.workspaces.ref(agent.workspaceId);
    if (!(await workspace.refresh())?.metadata?.[MARK]) return;
    // Whoever sent it, so that no later message is caught.
    await workspace.setMetadata({ [MARK]: null });
    if (source === "agent" || isPlugin(account) || isOwn(messageId)) return;
    for (const tell of apps) tell({ workspaceId: agent.workspaceId, work });
    return { type: "deny", message: DENIAL };
  });
}
