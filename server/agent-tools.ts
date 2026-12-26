import type { AgentToolDefinition, PluginServerContext } from "@getpaseo/plugin/server";
import { createAskTool } from "./ask-tool";
import type { RunStore } from "./run-store";
import { skillTool } from "./skill-tool";

export function offerAgentTools(server: PluginServerContext, runs: RunStore): void {
  const askTool = createAskTool(runs);
  server.addHook("agent.open.before", async ({ request }) => {
    // Paseo asks again after a reload or a restart, and reopens the agent when the answer differs.
    const tools: AgentToolDefinition[] = runs.findByAgent(request.agentId) ? [skillTool, askTool] : [];
    if (tools.length > 0) return { ...request, tools: [...request.tools, ...tools] };
  });
}
