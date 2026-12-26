import type {
  PluginClientContext,
  PluginTimelineRendererContribution,
  PluginTimelineTransformerContribution,
  PluginWorkspacePanelContribution,
} from "@getpaseo/plugin/client";
import { vi } from "vitest";
import contribute from "../../index.client";
import { only } from "../only";

type Command = Parameters<PluginClientContext["addSlashCommand"]>[0] & { context: "workspace" };
type CommandContext = Parameters<Command["onSubmit"]>[0];

// Runs the plugin's real client entry, and keeps what it adds to Paseo.
export function loadClientPart() {
  const panels = new Map<string, PluginWorkspacePanelContribution>();
  const commands = new Map<string, Command>();
  const transformers: PluginTimelineTransformerContribution<"user_message">[] = [];
  const renderers: PluginTimelineRendererContribution[] = [];
  const openSettings = vi.fn();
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
      addTimelineTransformer: (transformer) => {
        transformers.push(transformer as unknown as PluginTimelineTransformerContribution<"user_message">);
        return () => {};
      },
      addTimelineRenderer: (renderer) => {
        renderers.push(renderer as unknown as PluginTimelineRendererContribution);
        return () => {};
      },
      addCommandCenterItem: nothing,
      addSettingsScreen: nothing,
      openSettings,
    }),
  );
  return { panels, commands, transformers, renderers, openSettings };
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
