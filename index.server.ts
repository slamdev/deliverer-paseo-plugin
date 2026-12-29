import type { PluginServerContext } from "@getpaseo/plugin/server";
import { offerAgentTools } from "./server/agent-tools";
import { handleAnswers } from "./server/answers";
import { declineOtherQuestionTools } from "./server/question-tool";
import { catchUp, followStart, noteArchives } from "./server/catch-up";
import { adoptChildren, noteChosenSettings } from "./server/child-agents";
import { followArchives } from "./server/child-workspaces";
import { openClearing } from "./server/clear-workspaces";
import { continueRuns } from "./server/continue-run";
import { openDismissing } from "./server/dismiss";
import { noteMessages, openMessages } from "./server/messages";
import { moveRunsOn } from "./server/move-on";
import { notifyHuman } from "./server/notifications";
import { closeAnswers } from "./server/open-answers";
import { watchPaseoAgents } from "./server/paseo-agents";
import { remindAgents } from "./server/reminder";
import { retryAgents } from "./server/retry-run";
import { handleReviewRules } from "./server/review-rules";
import { followReviewSwitch } from "./server/review-switch";
import { openRunStore } from "./server/run-store";
import { handleSetResult } from "./server/set-result";
import { openSkillCopies } from "./server/skills";
import { noteCreatedAgents, startAgentsAgain } from "./server/start-agents";
import { handleStartRun } from "./server/start-run";
import { stopRuns } from "./server/stop-run";
import { noteTurns } from "./server/turns";
import { handleWatchAllRuns } from "./server/watch-all-runs";
import { handleWatchRun } from "./server/watch-run";
import { workMaps } from "./server/work-maps";
import { settingsDocument } from "./shared/settings";

export default async function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(settingsDocument);
  const review = await followReviewSwitch(settings);
  const runs = openRunStore(server.dataDir);
  const agents = await watchPaseoAgents(server.paseo, runs);
  await adoptChildren(server.paseo, runs, agents);
  const start = followStart(server);
  const copies = openSkillCopies(server.dataDir);
  const messages = openMessages(server.paseo, runs);
  const clear = openClearing(server.paseo, runs, agents);
  const parts = { server, runs, copies, settings, agents, clear, start };
  workMaps(parts);
  const moving = { moveOn: moveRunsOn(parts), ...startAgentsAgain(parts) };
  const turns = noteTurns(server, runs, agents, start, moving.moveOn);
  offerAgentTools(server, runs, copies, settings, moving.moveOn);
  // Before the hooks that look at and clear child workspaces: Paseo calls the hooks for an event one after another, and
  // those take their time.
  const stopping = stopRuns(server, runs, agents);
  const { countStops, whenNotBeingStopped, stopArchived } = stopping;
  const others = { clear, messages, moving, start, countStops, whenNotBeingStopped };
  const continueRun = continueRuns(server, runs, settings, agents, others);
  const dismiss = openDismissing(runs, stopping, clear, continueRun);
  retryAgents(server, runs, copies, moving, dismiss);
  handleSetResult(server, runs, { copies, dismiss, moveOn: moving.moveOn });
  const clearArchived = followArchives(server, runs, agents, clear);
  noteChosenSettings(server);
  declineOtherQuestionTools(server, runs);
  noteCreatedAgents(server, runs);
  noteMessages(server, runs, whenNotBeingStopped, turns);
  remindAgents(runs, agents, messages, start);
  closeAnswers(runs, agents, start);
  handleStartRun(parts);
  handleAnswers(server, runs, messages);
  handleReviewRules(server);
  handleWatchRun(server, runs, agents, review, clear);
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
