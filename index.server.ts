import type { PluginServerContext } from "@getpaseo/plugin/server";
import { offerAgentTools } from "./server/agent-tools";
import { handleAnswers } from "./server/answers";
import { declineOtherQuestionTools } from "./server/ask-tool";
import { catchUp, followStart, noteArchives } from "./server/catch-up";
import { adoptChildren, noteChosenSettings } from "./server/child-agents";
import { followArchives } from "./server/child-workspaces";
import { openClearing } from "./server/clear-workspaces";
import { continueRuns } from "./server/continue-run";
import { noteMessages, openMessages } from "./server/messages";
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
  await adoptChildren(server.paseo, runs, agents);
  const start = followStart(server);
  const copies = openSkillCopies(server.dataDir);
  const messages = openMessages(server.paseo, runs);
  const clear = openClearing(server.paseo, runs, agents);
  const moving = moveRunsOn(server, runs, copies, settings, agents, clear, start);
  offerAgentTools(server, runs, copies, settings, moving.moveOn);
  // Before the hooks that look at and clear child workspaces: Paseo calls the hooks for an event one after another, and
  // those take their time.
  const { whenNotBeingStopped, stopArchived } = stopRuns(server, runs, agents);
  continueRuns(server, runs, settings, agents, { clear, messages, moving, start, whenNotBeingStopped });
  const clearArchived = followArchives(server, runs, agents, clear);
  noteChosenSettings(server);
  declineOtherQuestionTools(server, runs);
  noteCreatedAgents(server, runs);
  noteMessages(server, runs, whenNotBeingStopped);
  remindAgents(runs, agents, messages, start);
  handleStartRun(server, runs, copies, settings);
  handleAnswers(server, runs, messages);
  handleWatchRun(server, runs, agents);
  handleWatchAllRuns(server, runs, agents);
  await noteArchives(server.paseo, runs, (workspaceId) => {
    stopArchived(workspaceId);
    clearArchived(workspaceId);
  });
  await catchUp(server, runs, agents, messages, start);
  const stopNotifying = notifyHuman(server, runs, agents);
  return () => {
    start.stop();
    runs.close();
    stopNotifying();
  };
}
