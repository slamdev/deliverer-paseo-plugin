import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createAskTool } from "./ask-tool";
import { createReportTool } from "./report-tool";
import { findAgent, type RunStore } from "./run-store";
import { createSkillTool } from "./skill-tool";
import type { SkillCopies } from "./skills";

export function offerAgentTools(
  server: PluginServerContext,
  runs: RunStore,
  copies: SkillCopies,
  afterReport: (agentId: string) => void,
): void {
  const askTool = createAskTool(runs);
  server.addHook("agent.open.before", async ({ request }) => {
    const agent = findAgent(runs.findByAgent(request.agentId), request.agentId);
    if (!agent) return;
    // Paseo asks again after a reload or a restart, and reopens the agent when the answer differs.
    const tools = [
      createSkillTool(copies, agent.skills.copy),
      askTool,
      createReportTool(runs, agent.stage, afterReport),
    ];
    return { ...request, tools: [...request.tools, ...tools] };
  });
}
