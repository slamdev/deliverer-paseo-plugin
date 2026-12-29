import type { PluginServerContext, PluginSettings } from "@getpaseo/plugin/server";
import type { settingsDocument } from "../shared/settings";
import type { Start } from "./catch-up";
import type { PaseoAgents } from "./paseo-agents";
import type { RunStore } from "./run-store";
import type { SkillCopies } from "./skills";

export type Settings = PluginSettings<typeof settingsDocument.schema>;
export type StoredSettings = Awaited<ReturnType<Settings["read"]>>;

// What everything that starts agents works with. There is one, made when the plugin starts.
export interface Parts {
  server: PluginServerContext;
  runs: RunStore;
  copies: SkillCopies;
  settings: Settings;
  agents: PaseoAgents;
  // Clears the marked child workspaces of a run.
  clear: (workspaceId: string) => Promise<void>;
  start: Start;
}
