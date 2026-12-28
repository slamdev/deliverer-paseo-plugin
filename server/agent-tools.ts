import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createQuestionTool } from "./question-tool";
import { admitChild } from "./child-agents";
import type { Settings } from "./parts";
import { createReportTool } from "./report-tool";
import { findStageAgent, type RunStore } from "./run-store";
import { RUN_LABEL } from "./start-agents";
import { createSkillTool } from "./skill-tool";
import type { SkillCopies } from "./skills";
import { refusingTools } from "./unreadable-run";

export function offerAgentTools(
  server: PluginServerContext,
  runs: RunStore,
  copies: SkillCopies,
  settings: Settings,
  afterReport: (agentId: string) => void,
): void {
  const questionTool = createQuestionTool(runs);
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
    if (agent.id === agentId) tools.push(questionTool, createReportTool(runs, agent, afterReport));
    return { ...request, tools: [...request.tools, ...tools] };
  });
}
