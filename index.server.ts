import type { PluginServerContext } from "@getpaseo/plugin/server";
import { offerAgentTools } from "./server/agent-tools";
import { handleAnswers } from "./server/answers";
import { declineOtherQuestionTools } from "./server/ask-tool";
import { noteChosenSettings } from "./server/child-agents";
import { followArchives } from "./server/child-workspaces";
import { openClearing } from "./server/clear-workspaces";
import { noteMessages } from "./server/messages";
import { notifyHuman } from "./server/notifications";
import { watchPaseoAgents } from "./server/paseo-agents";
import { remindAgents } from "./server/reminder";
import { openRunStore } from "./server/run-store";
import { handleStartRun, moveRunsOn, noteCreatedAgents } from "./server/runs";
import { openSkillCopies } from "./server/skills";
import { stopRuns } from "./server/stop-run";
import { handleWatchAllRuns } from "./server/watch-all-runs";
import { handleWatchRun } from "./server/watch-run";
import { settingsDocument } from "./shared/settings";

export default async function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(settingsDocument);
  const runs = openRunStore(server.dataDir);
  const agents = await watchPaseoAgents(server.paseo, runs);
  const copies = openSkillCopies(server.dataDir);
  const clear = openClearing(server.paseo, runs, agents);
  offerAgentTools(server, runs, copies, settings, moveRunsOn(server, runs, copies, settings, agents, clear));
  followArchives(server, runs, agents, clear);
  const whenNotBeingStopped = stopRuns(server, runs, agents);
  noteChosenSettings(server);
  declineOtherQuestionTools(server, runs);
  noteCreatedAgents(server, runs);
  noteMessages(server, runs, whenNotBeingStopped);
  remindAgents(server, runs, agents);
  handleStartRun(server, runs, copies, settings);
  handleAnswers(server, runs);
  handleWatchRun(server, runs, agents);
  handleWatchAllRuns(server, runs, agents);
  return notifyHuman(server, runs, agents);
}
