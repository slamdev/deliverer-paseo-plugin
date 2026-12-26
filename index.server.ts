import type { PluginServerContext } from "@getpaseo/plugin/server";
import { offerAgentTools } from "./server/agent-tools";
import { handleAnswers } from "./server/answers";
import { declineOtherQuestionTools } from "./server/ask-tool";
import { createPings, createPingTool } from "./server/ping";
import { openRunStore } from "./server/run-store";
import { handleStartRun, moveRunsOn, noteCreatedAgents } from "./server/runs";
import { handleWatchRun } from "./server/watch-run";
import { listPingsRpc } from "./shared/ping";
import { settingsDocument } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  const pings = createPings();
  const pingTool = createPingTool(pings);
  server.handle(listPingsRpc, ({ workspaceId }) => ({ pings: pings.list(workspaceId) }));
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.labels["deliverer/ping"] !== "true") return;
    return { ...request, tools: [...request.tools, pingTool] };
  });
  const settings = server.registerSettings(settingsDocument);
  const runs = openRunStore(server.dataDir);
  offerAgentTools(server, runs, moveRunsOn(server, runs, settings));
  declineOtherQuestionTools(server, runs);
  noteCreatedAgents(server, runs);
  handleStartRun(server, runs, settings);
  handleAnswers(server, runs);
  handleWatchRun(server, runs);
  return () => {};
}
