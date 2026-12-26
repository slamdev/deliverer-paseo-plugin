import { randomUUID } from "node:crypto";
import type { PluginServerContext, PluginSettings } from "@getpaseo/plugin/server";
import { startRunRpc } from "../shared/run";
import { rowInEffect, type settingsDocument, type SettingsRow } from "../shared/settings";
import { ROUTES, STAGE_NAMES, type StageId } from "../shared/stages";
import { agentSettings, providerAndModel } from "./agent-config";
import type { RunStore } from "./run-store";
import { findStage, firstPrompt } from "./stages";

type Paseo = PluginServerContext["paseo"];

// Returns before the agent runs: Paseo can take longer for that than the client part may wait for its call.
function startStageAgent(paseo: Paseo, runs: RunStore, workspaceId: string, stage: StageId, row: SettingsRow): void {
  const agentId = randomUUID();
  // Before Paseo knows the agent, because it asks for the agent's tools while it creates it.
  const run = runs.change(workspaceId, ({ agents }) => agents.push({ id: agentId, stage }));
  paseo.workspaces
    .ref(workspaceId)
    .agents.create({
      agentId,
      title: STAGE_NAMES[stage],
      // Paseo would open a tab for it on every device.
      background: true,
      labels: { "deliverer/run": workspaceId, "deliverer/stage": stage },
      config: { provider: providerAndModel(row), ...agentSettings(row) },
      prompt: firstPrompt(findStage(stage), run, row),
    })
    .catch((error: unknown) => {
      runs.change(workspaceId, ({ agents }) => {
        const agent = agents.find(({ id }) => id === agentId);
        if (agent) agent.error = error instanceof Error ? error.message : String(error);
      });
    });
}

export function handleStartRun(
  server: PluginServerContext,
  runs: RunStore,
  settings: PluginSettings<typeof settingsDocument.schema>,
): void {
  server.handle(startRunRpc, async ({ workspaceId, route, work }) => {
    const stored = await settings.read();
    if (stored.status === "invalid") throw new Error(`The settings of the plugin cannot be read: ${stored.error}`);
    const stage = ROUTES[route][0];
    const row = rowInEffect(stored.values.rows, findStage(stage).row);
    if (!row) throw new Error("The Default row is not set. Choose its provider in the settings of the plugin.");
    if (runs.get(workspaceId)) throw new Error("This workspace already has a run. New work needs a new workspace.");
    runs.add({ format: 1, workspaceId, route, work, agents: [] });
    // Not the caller's client, which ends with this call.
    startStageAgent(server.paseo, runs, workspaceId, stage, row);
    return {};
  });
}
