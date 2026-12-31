import type {
  PluginButton,
  PluginClientContext,
  PluginComposerItemContribution,
  PluginLayoutTab,
  PluginNotificationOpenHandler,
  PluginPanelTarget,
  PluginTimelineRendererContribution,
  PluginTimelineTransformerContribution,
  PluginWorkspaceLayout,
  PluginWorkspaceLayoutState,
  PluginWorkspacePanelContribution,
  PluginWorkspaceRowBadgeItemContribution,
} from "@getpaseo/plugin/client";
import { subscribePluginRpc } from "@getpaseo/plugin/client/host";
import { vi } from "vitest";
import contribute from "../../index.client";
import { only } from "../only";
import { surfaceProps } from "./render";
import { Subscriptions } from "./subscriptions";

type Command = Parameters<PluginClientContext["addSlashCommand"]>[0] & { context: "workspace" };
type CommandContext = Parameters<Command["onSubmit"]>[0];

// Runs the plugin's real client entry, and keeps what it adds to Paseo. `server` plays what the entry itself subscribes to.
export function loadClientPart(server = new Subscriptions()) {
  const panels = new Map<string, PluginWorkspacePanelContribution>();
  const commands = new Map<string, Command>();
  const transformers: PluginTimelineTransformerContribution<"user_message">[] = [];
  const renderers: PluginTimelineRendererContribution[] = [];
  const badges: PluginWorkspaceRowBadgeItemContribution[] = [];
  const composerItems: PluginComposerItemContribution[] = [];
  // By the workspace whose header they are in.
  const headerButtons = new Map<string, PluginButton>();
  const notificationHandlers: PluginNotificationOpenHandler[] = [];
  // What was opened, and in which workspace.
  const open = vi.fn<(workspaceId: string, target: PluginPanelTarget) => void>();
  const openSettings = vi.fn();
  // Calls of the entry itself. A test that expects one gives the answer.
  const rpc = vi.fn<(...call: unknown[]) => Promise<unknown>>(async () => {
    throw new Error("This test gives no answer for a call of the client entry");
  });
  // By workspace.
  const tabs = new Map<string, PluginLayoutTab[]>();
  const layoutListeners = new Set<{ workspaceId: string; tell: () => void }>();
  const panelsIn = (workspaceId: string) => (tabs.get(workspaceId) ?? []).map(({ panelId }) => panelId);
  function setTabs(workspaceId: string, next: PluginLayoutTab[]): void {
    tabs.set(workspaceId, next);
    for (const listener of layoutListeners) if (listener.workspaceId === workspaceId) listener.tell();
  }
  let opened = 0;
  // Paseo or the human opens a tab. `panelId` is a qualified one, such as `paseo/draft`.
  function addTab(workspaceId: string, panelId: string): string {
    const id = `tab-${++opened}`;
    const tab = only<PluginLayoutTab>("tab", { id, panelId });
    setTabs(workspaceId, [...(tabs.get(workspaceId) ?? []), tab]);
    return id;
  }
  const nothing = () => () => {};
  contribute(
    only<PluginClientContext>("client", {
      addWorkspacePanel: (panel: unknown) => {
        const added = panel as PluginWorkspacePanelContribution;
        panels.set(added.id, added);
        return () => {};
      },
      addSlashCommand: (command) => {
        commands.set(command.name, command as Command);
        return () => {};
      },
      addComposerItem: (item) => {
        composerItems.push(item);
        return () => {};
      },
      addTimelineTransformer: (transformer) => {
        transformers.push(transformer as unknown as PluginTimelineTransformerContribution<"user_message">);
        return () => {};
      },
      addTimelineRenderer: (renderer) => {
        renderers.push(renderer as unknown as PluginTimelineRendererContribution);
        return () => {};
      },
      paseo: only<PluginClientContext["paseo"]>("paseo", { observeEvents: server.observeEvents }),
      subscribe: (contract, input, onEvent, options) =>
        subscribePluginRpc(contract, server.subscribe, input, onEvent, options),
      addWorkspaceRowBadgeItem: (badge) => {
        badges.push(badge as PluginWorkspaceRowBadgeItemContribution);
        return () => {};
      },
      addHeaderButton: ({ id, workspaceId, button }) => {
        if (headerButtons.has(workspaceId)) throw new Error(`Duplicate plugin button: ${id}`);
        headerButtons.set(workspaceId, button as PluginButton);
        return { update() {}, remove: () => void headerButtons.delete(workspaceId) };
      },
      onNotificationOpen: (handler) => {
        notificationHandlers.push(handler);
        return () => {};
      },
      workspaceLayout: (workspaceId) =>
        only<PluginWorkspaceLayout>("workspaceLayout", {
          open: (target) => {
            open(workspaceId, target);
            const panelId = `deliverer/${target.panelId}`;
            const known = tabs.get(workspaceId)?.find((tab) => tab.panelId === panelId);
            return { tabId: known?.id ?? addTab(workspaceId, panelId), paneId: null };
          },
          close: (tabId) => setTabs(workspaceId, tabs.get(workspaceId)?.filter(({ id }) => id !== tabId) ?? []),
          get: () => only<PluginWorkspaceLayoutState>("layout", { tabs: tabs.get(workspaceId) ?? [] }),
          subscribe: (listener) => {
            const own = { workspaceId, tell: () => listener({ type: "changed" }) };
            layoutListeners.add(own);
            return () => void layoutListeners.delete(own);
          },
        }),
      addCommandCenterItem: nothing,
      addSettingsScreen: nothing,
      openSettings,
      rpc: rpc as unknown as PluginClientContext["rpc"],
    }),
  );
  return {
    panels,
    commands,
    composerItems,
    transformers,
    renderers,
    badges,
    headerButtons,
    notificationHandlers,
    open,
    openSettings,
    rpc,
    addTab,
    panelsIn,
  };
}

// Draws a message to `agent-1` as Paseo does in a chat: `null` when the plugin leaves it to Paseo.
export function drawMessage({ transformers, renderers }: ReturnType<typeof loadClientPart>, text: string) {
  const [item] = transformers
    .map(({ transform }) => transform({ item: { type: "user_message", text }, phase: "complete" })?.items ?? [])
    .flat();
  if (!item) return null;
  if (item.type !== "plugin") throw new Error("The plugin put something in the chat that Paseo draws itself");
  const renderer = renderers.find(({ kind, version }) => kind === item.kind && version === item.version);
  if (!renderer) throw new Error(`Nothing draws "${item.kind}"`);
  const data = renderer.schema.parse(JSON.parse(JSON.stringify(item.data)));
  const props = { ...surfaceProps, agentId: "agent-1", workspaceId: "workspace-1", timestamp: new Date(0) };
  return <renderer.Component {...props} item={{ ...item, data }} />;
}

// Types a command in the workspace's message box. Returns what the command opened.
export function submit(command: Command | undefined, args: string, workspaceId: string, rpc: CommandContext["rpc"]) {
  const open = vi.fn(() => ({ tabId: "tab-1", paneId: null }));
  void command?.onSubmit(
    only<CommandContext>("command", {
      args,
      workspace: only<CommandContext["workspace"]>("workspace", { id: workspaceId }),
      workspaceLayout: only<CommandContext["workspaceLayout"]>("workspaceLayout", { open }),
      rpc,
    }),
  );
  return open;
}
