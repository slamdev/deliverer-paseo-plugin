import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { caughtCommandsSubscription, workOf } from "../shared/deliver";
import { isOwn } from "./chat";
import { isPlugin } from "./turns";

type Caught = z.input<typeof caughtCommandsSubscription.event>;

// In the metadata of a workspace that was created with the command as its first message.
const MARK = "deliverer.command";

// Paseo shows it in the draft chat, which the app closes when it starts the run. So the human reads it only where no app
// was told. At most 400 characters, or Paseo ignores the denial.
const DENIAL = "The run did not start. Send the command again to start it.";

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

  server.addHook("workspace.create.before", async ({ request }) => {
    const { firstAgentContext, agent } = request;
    const work = workOf(firstAgentContext?.prompt ?? "");
    if (!work || agent?.images?.length || firstAgentContext?.attachments?.length) return;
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
