import type { PluginHookRequests, PluginServerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { caughtCommandsSubscription, NO_WORK, workOf } from "../shared/deliver";
import { isOwn } from "./chat";
import { git } from "./git";
import { isPlugin } from "./turns";

type Caught = z.input<typeof caughtCommandsSubscription.event>;
type FirstContext = NonNullable<PluginHookRequests["workspace.create.before"]["firstAgentContext"]>;
type Source = PluginHookRequests["workspace.create.before"]["source"];
type Attachment = NonNullable<FirstContext["attachments"]>[number];

// In the metadata of a workspace that was created with the command as its first message.
const MARK = "deliverer.command";

// Paseo shows it in the draft chat, which the app closes when it starts the run. So the human reads it only where no app
// was told. At most 400 characters, or Paseo ignores the denial.
const DENIAL = "The run did not start. Send the command again to start it.";

// Paseo shows these on the New workspace screen, after words of its own. It keeps the text and the attachments there,
// all but a forked chat.
const NEEDS_PROJECT = "/deliver needs a project, because a run works in its Git repository. Choose one and send again.";
const TAKES_NO_FILES =
  "/deliver takes no files. Remove them, send again, and attach them in Refine's chat once the run has started.";

const TAKES_NO_OTHERS =
  "/deliver passes on only the text. Put what matters in the attached chat or plugin item into it, and send again without the attachment.";
const NEEDS_LINKS =
  "/deliver passes on only the text. Put the link of each attached issue or PR into it, and send again.";

// A file of the project comes as a text. So do another plugin's item and a forked chat, but with one of these fields.
function isFile(attachment: Attachment): boolean {
  if (attachment.type === "text") return !attachment.externalResource && !attachment.contextKind;
  return attachment.type === "uploaded_file";
}

type ForgeItem = Extract<Attachment, { number: number }>;

const isForgeItem = (attachment: Attachment): attachment is ForgeItem => "number" in attachment;

// GitLab has two addresses for one issue. An attached issue has the one that GitLab's version prefers, while Paseo
// attaches a typed link by itself only when it has "issues" in it.
const comparable = (text: string): string => text.toLowerCase().replaceAll("/-/work_items/", "/-/issues/");

// At least as loose as Paseo, which attaches an issue or a PR by itself when its link is typed: also with http, in any
// case, or as the link of a page below it. It also attaches a PR that is picked as the starting point, without any link.
function hasLinkOf({ url }: ForgeItem, work: string): boolean {
  const link = comparable(url).replace(/^https?:\/\//, "");
  const [, ...afterLinks] = comparable(work).split(link);
  return afterLinks.some((rest) => !/^\d/.test(rest));
}

interface Address {
  host: string;
  path: string;
}

function addressOf(url: string): Address | null {
  try {
    const { hostname, pathname } = new URL(url);
    return { host: hostname.toLowerCase(), path: decodeURIComponent(pathname).toLowerCase() };
  } catch {
    return null;
  }
}

// Where the project's remote has its repository. Paseo reads the same remote to know the links it attaches.
async function remoteRepositoryOf(source: Source): Promise<Address | null> {
  if (source.kind === "managed_directory") return null;
  const directory = source.kind === "directory" ? source.path : source.cwd;
  if (!directory) return null;
  // Git can't run where the folder is gone.
  const remote = await git(directory, "config", "--get", "remote.origin.url").catch(() => null);
  if (!remote) return null;
  // `git@host:path` is no URL.
  const address = addressOf(remote.includes("://") ? remote : remote.replace(/^[^@]+@([^:]+):/, "ssh://$1/"));
  const path = address?.path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  if (!address || !path) return null;
  // GitHub's host for SSH through the port of HTTPS.
  return { host: address.host === "ssh.github.com" ? "github.com" : address.host, path };
}

// An attached item has the forge's current address, while the remote and a typed link can have the one from before the
// repository was renamed or moved. As in Paseo, the port doesn't matter.
function hasLinkByRemote({ host, path }: Address, { type, number }: ForgeItem, work: string): boolean {
  const kinds = type.endsWith("issue") ? "issues|work_items" : "pulls?|merge_requests";
  const item = new RegExp(`^(-/)?(${kinds})/${number}(?!\\d)`);
  const start = `/${path}/`;
  return (work.match(/https?:\/\/[^\s<>"'`)\]]+/gi) ?? []).some((link) => {
    const address = addressOf(link);
    return address?.host === host && address.path.startsWith(start) && item.test(address.path.slice(start.length));
  });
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
    // Without an agent it is a workspace for a terminal program, which gets the text itself. The mark would stay there.
    if (!agent || work === undefined || isPlugin(account) || origin.agentId) return;
    const attachments = firstAgentContext?.attachments ?? [];
    // First, because Paseo drops a forked chat from the screen with any refusal, and the next send would start without it.
    if (!attachments.every((one) => isFile(one) || isForgeItem(one))) throw new Error(TAKES_NO_OTHERS);
    // The app gets only the work, so Refine would begin without the item. Before missing work, because the link is work
    // enough.
    const unlinked = attachments.filter(isForgeItem).filter((item) => !hasLinkOf(item, work));
    if (unlinked.length > 0) {
      const repository = await remoteRepositoryOf(source);
      if (!repository || !unlinked.every((item) => hasLinkByRemote(repository, item, work)))
        throw new Error(NEEDS_LINKS);
    }
    if (!work) throw new Error(NO_WORK);
    // The choice "No project". Paseo hides such a workspace from plugins, so the command could not be caught in it.
    if (source.kind === "managed_directory") throw new Error(NEEDS_PROJECT);
    if (agent.images?.length || attachments.some(isFile)) throw new Error(TAKES_NO_FILES);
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
