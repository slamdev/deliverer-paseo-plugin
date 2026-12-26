import type { PluginServerContext } from "@getpaseo/plugin/server";
import { offerAgentTools } from "./server/agent-tools";
import { handleAnswers } from "./server/answers";
import { declineOtherQuestionTools } from "./server/ask-tool";
import { openRunStore } from "./server/run-store";
import { handleStartRun, moveRunsOn, noteCreatedAgents } from "./server/runs";
import { handleWatchRun } from "./server/watch-run";
import { settingsDocument } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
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
