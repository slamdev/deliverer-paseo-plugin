import type { PluginServerContext, PluginSettings } from "@getpaseo/plugin/server";
import type { settingsDocument } from "../shared/settings";
import { createAskTool } from "./ask-tool";
import { admitChild } from "./child-agents";
import { createReportTool } from "./report-tool";
import { findStageAgent, type RunStore } from "./run-store";
import { RUN_LABEL } from "./runs";
import { createSkillTool } from "./skill-tool";
import type { SkillCopies } from "./skills";
import { refusingTools } from "./unreadable-run";

export function offerAgentTools(
  server: PluginServerContext,
  runs: RunStore,
  copies: SkillCopies,
  settings: PluginSettings<typeof settingsDocument.schema>,
  afterReport: (agentId: string) => void,
): void {
  const askTool = createAskTool(runs);
  server.addHook("agent.open.before", async ({ request }) => {
    const { agentId, reason } = request;
    if (runs.unreadable.has(request.labels[RUN_LABEL] ?? "")) {
      return { ...request, tools: [...request.tools, ...refusingTools] };
    }
    // An agent that Paseo has already is not refused, whatever the settings say by now.
    if (reason === "create" && !runs.findByAgent(agentId)) await admitChild(server.paseo, request, runs, settings);
    const agent = findStageAgent(runs.findByAgent(agentId), agentId);
    if (!agent) return;
    // Paseo asks again after a reload or a restart, and reopens the agent when the answer differs.
    const tools = [createSkillTool(copies, agent.skills.copy)];
    if (agent.id === agentId) tools.push(askTool, createReportTool(runs, agent.stage, afterReport));
    return { ...request, tools: [...request.tools, ...tools] };
  });
}
