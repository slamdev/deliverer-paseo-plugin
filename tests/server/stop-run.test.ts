import { statSync } from "node:fs";
import path from "node:path";
import { changeAnswerRpc, saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import { allRunsSubscription, type RunView, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import { human, system } from "./stand-in/accounts";
import type { Agent } from "./stand-in/agents";
import { expect, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter/issues";
const ACCEPTED = { text: "Accepted. The run moves on without you. End your turn." };

// Time for what must not happen, longer than the plugin holds a notification back.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

const explore = { title: "Explore", provider: "fake/large" };

// The agent of a run's first stage in its first turn, the human's press on Stop run, and what the Run tab and the badge
// show.
const test = base.extend<{
  refine: Agent;
  stop: () => Promise<void>;
  run: () => RunView | null | undefined;
  badge: () => object | undefined;
}>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
  stop: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(stopRunRpc, { workspaceId });
    }),
  run: async ({ paseo, workspaceId }, use) =>
    use(() => {
      const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
      close();
      return events[0]?.run;
    }),
  badge: async ({ paseo }, use) =>
    use(() => {
      const { events, close } = paseo.plugin.watch(allRunsSubscription, {});
      close();
      return events[0]?.runs[0];
    }),
});

test("Stop run stops every agent, those of child agents in other workspaces included", async ({
  paseo,
  refine,
  stop,
  run,
  badge,
}) => {
  paseo.workspaces.push({ id: "wks_2", directory: paseo.workspace("wks_1").directory });
  const child = await refine.createChild({ ...explore, workspaceId: "wks_2" });
  const grandchild = await child.createChild({ ...explore, title: "Look" });
  expect(run()).not.toHaveProperty("stopped");

  await stop();
  await expect.poll(() => [refine, child, grandchild].map(({ isInTurn }) => isInTurn)).toEqual([false, false, false]);
  expect(run()).toMatchObject({
    stopped: { notStopped: [] },
    stages: [
      { state: "stopped", agents: [{ state: "stopped", children: [{ state: "stopped" }, { state: "stopped" }] }] },
      { state: "not started" },
      { state: "not started" },
      { state: "not started" },
      { state: "not started" },
      { state: "not started" },
      { state: "not started" },
      { state: "not started" },
      { state: "not started" },
    ],
  });
  expect(badge()).toMatchObject({ stage: "Refine", state: "stopped" });

  await aWhile();
  expect(refine.messages).toEqual([]);
  expect(paseo.notifications).toEqual([]);
});

const states = (run: RunView | null | undefined) => {
  const [agent] = run?.stages[0]?.agents ?? [];
  return [agent?.state, ...(agent?.children.map(({ state }) => state) ?? [])];
};

// Paseo wakes an agent about two seconds after its child agent has ended, also when that was stopped.
test("a parent that its stopped child wakes is stopped again, at any depth and also after a reload", async ({
  paseo,
  refine,
  stop,
  run,
}) => {
  const child = await refine.createChild(explore);
  const grandchild = await child.createChild({ ...explore, title: "Look" });
  child.waitFor({ childAgents: 1 });
  child.endTurn();
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  await stop();
  await expect.poll(() => grandchild.isInTurn).toBe(false);

  child.waitFor({});
  child.startTurn();
  await expect.poll(() => child.isInTurn).toBe(false);
  await paseo.reloadPlugin();
  refine.waitFor({});
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
  expect(states(run())).toEqual(["stopped", "stopped", "stopped"]);
});

test("a turn that began while the plugin was not running is stopped", async ({ paseo, refine, stop }) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What were you doing?");
  refine.endTurn();
  await paseo.reloadPlugin(() => refine.startTurn());
  await expect.poll(() => refine.isInTurn).toBe(false);
});

test("a stopped agent whose answer a restart of Paseo cut off answers the next message", async ({
  paseo,
  refine,
  stop,
  run,
}) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What were you doing?");
  await paseo.restart();
  expect(states(run())).toEqual(["stopped"]);
  await refine.hear("What is left?", { into: "running turn" });
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

test("an answer goes on through a reload of the plugin", async ({ paseo, refine, stop }) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What were you doing?");
  await paseo.reloadPlugin();
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

test("a stopped agent answers the human, and the run stays stopped", async ({ paseo, refine, stop, run, badge }) => {
  const child = await refine.createChild(explore);
  await stop();
  await expect.poll(() => [refine.isInTurn, child.isInTurn]).toEqual([false, false]);
  for (const agent of [refine, child]) {
    await agent.hear("What were you doing?");
    await aWhile();
    expect(agent.isInTurn).toBe(true);
    expect(states(run())).toEqual(["stopped", "stopped"]);
    agent.endTurn();
  }
  await aWhile();
  expect(states(run())).toEqual(["stopped", "stopped"]);
  expect(badge()).toMatchObject({ state: "stopped" });
  expect(refine.messages).toEqual([]);
  expect(paseo.notifications).toEqual([]);

  // Its answer to the human wakes the parent too.
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
});

// Paseo loses a message that goes into a turn while that is cancelled.
test("a message that arrives while a woken agent is stopped again is answered", async ({ refine, stop }) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  refine.startTurn();
  await refine.hear("What is left?", { into: "running turn" });
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

test("a message that takes the place of a turn that woke the agent is answered", async ({ refine, stop }) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What is left?", { meanwhile: () => refine.startTurn() });
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

// Paseo wakes no agent for two seconds after it was cancelled.
test("a wake after the human cancelled an answer is stopped", async ({ refine, stop }) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What is left?");
  refine.endTurn({ kind: "canceled", reason: "Interrupted" });
  await new Promise((resolve) => setTimeout(resolve, 1100));
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
});

// The human wrote it before they pressed Stop run.
test("a message from before the stop does not keep a turn going", async ({ refine, stop }) => {
  await refine.hear("Look at the menu");
  refine.endTurn();
  await refine.hear("Look at the footer too", { meanwhile: stop });
  await expect.poll(() => refine.isInTurn).toBe(false);
});

// Then no turn begins with it, and the next one is a wake.
test("a wake after the human took back a message that waited for its turn is stopped", async ({ refine, stop }) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What is left?");
  refine.unqueue(await refine.queueUp("And the footer?"));
  refine.endTurn();
  await new Promise((resolve) => setTimeout(resolve, 2300));
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
});

test("a message that waited for its turn is answered in a stopped run", async ({ paseo, refine, stop }) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What is left?");
  await refine.queueUp("And the footer?");
  await paseo.reloadPlugin();
  refine.endTurn();
  refine.startTurn(human);
  await new Promise((resolve) => setTimeout(resolve, 2300));
  expect(refine.isInTurn).toBe(true);
});

// Claude begins a turn of its own for it when it is already writing its last text.
test("a message into an answer that is about to end is answered too", async ({ refine, stop }) => {
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What were you doing?");
  await refine.hear("And what is left?", { into: "running turn" });
  refine.endTurn();
  refine.startTurn(system, { byItself: true });
  await aWhile();
  expect(refine.isInTurn).toBe(true);

  refine.endTurn();
  refine.startTurn(system, { byItself: true });
  await expect.poll(() => refine.isInTurn).toBe(false);
});

// Runs are kept for good, and each start of the plugin goes through all of them.
test("a start of the plugin writes no stopped run again", async ({ paseo, workspaceId, refine, stop }) => {
  await refine.createChild(explore);
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await aWhile();
  const fileOfRun = () => statSync(path.join(paseo.dataDir, "runs", `${workspaceId}.json`)).mtimeMs;
  const before = fileOfRun();
  await paseo.reloadPlugin();
  await new Promise((resolve) => setTimeout(resolve, 800));
  expect(fileOfRun()).toBe(before);
});

test("a failed run can be stopped, and keeps saying why it failed", async ({ refine, stop, run, badge }) => {
  refine.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await stop();
  expect(run()?.stages[0]?.agents[0]).toMatchObject({
    state: "stopped",
    failure: [{ detail: "You've hit your limit" }],
  });
  expect(badge()).toMatchObject({ state: "stopped" });
});

test("an agent that cannot be stopped is named until its turn ends", async ({ paseo, refine, stop, run }) => {
  const child = await refine.createChild(explore);
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  paseo.cannotStop = "The agent did not answer";
  await stop();
  await expect.poll(() => run()?.stopped).toEqual({ notStopped: ["Explore"] });
  child.endTurn();
  await expect.poll(() => run()?.stopped).toEqual({ notStopped: [] });
});

// Paseo ends its turn alone.
test("an agent whose provider's subagents go on after a stop is named", async ({ refine, stop, run }) => {
  const child = await refine.createChild(explore);
  child.waitFor({ subagents: 1 });
  await stop();
  await expect.poll(() => run()?.stopped).toEqual({ notStopped: ["Explore"] });
  expect(child.isInTurn).toBe(false);
  expect(run()?.stages[0]?.agents[0]?.children).toMatchObject([{ state: "stopped" }]);
});

// Paseo creates it at that moment, which takes a while.
test("an agent that was being started is stopped as soon as it runs", async ({ paseo, workspaceId, stop }) => {
  let start = () => {};
  paseo.createTakes = new Promise((resolve) => (start = resolve));
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  await stop();
  start();
  const refine = await paseo.waitForAgent("Refine");
  await expect.poll(() => refine.isInTurn).toBe(false);
});

test("a stopped run starts no child agent", async ({ paseo, refine, stop }) => {
  await stop();
  await refine.hear("Look at the footer too");
  await expect(refine.createChild(explore)).rejects.toThrow(
    "This agent was not created. The user stopped this run. Create it again once the run is continued.",
  );
  expect(paseo.agents).toEqual([refine]);
});

const briefing = `${forge}/1`;

test("a report from before the stop counts, but the next stage does not start", async ({
  paseo,
  refine,
  stop,
  run,
  badge,
}) => {
  expect(await refine.callTool("deliverer_report", { briefing })).toEqual(ACCEPTED);
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await aWhile();
  await paseo.reloadPlugin();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  expect(run()?.stages).toMatchObject([{ state: "finished" }, { state: "not started" }, {}, {}, {}, {}, {}, {}, {}]);
  expect(badge()).toMatchObject({ stage: "Refine", state: "stopped" });
  await refine.hear("What did you publish?");
  expect(await refine.callTool("deliverer_report", { briefing })).toEqual({
    text: "This was already accepted. End your turn.",
  });
});

test("a report during the stop is refused", async ({ paseo, refine, stop }) => {
  await stop();
  await refine.hear("Go on and report");
  expect(await refine.callTool("deliverer_report", { briefing })).toEqual({
    isError: true,
    text: "Not accepted: the user stopped this run. Leave everything as it is, tell the user that you are ready to report, and end your turn. Report again when the run is continued.",
  });
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
});

const question = (title: string) => ({ title, body: "Decide this", recommended: "Yes" });

test("a stop closes the question sheet, and its drafts are kept", async ({ paseo, refine, stop, run, badge }) => {
  await refine.callTool("deliverer_ask", { questions: [question("By mail?"), question("In the footer?")] });
  refine.endTurn();
  await expect.poll(() => paseo.notifications).toHaveLength(1);
  const target = { agentId: refine.id, roundId: run()?.stages[0]?.agents[0]?.round?.id ?? "" };
  await stop();
  expect(run()?.stages[0]?.agents[0]?.round).toBeNull();
  expect(badge()).toMatchObject({ state: "stopped", questions: 0 });

  // What the human was just typing on the sheet arrives after the stop.
  const answers = [{ picks: ["Yes"], text: "" }, null];
  expect(await paseo.plugin.call(saveAnswersRpc, { ...target, answers })).toEqual({ refused: null });
  expect(await paseo.plugin.call(sendAnswersRpc, target)).toEqual({
    refused: "This run is stopped. The answers can be sent once it is continued.",
  });
  expect(refine.messages).toEqual([]);
});

test("a sent answer cannot be changed while the run is stopped", async ({ paseo, refine, stop, run }) => {
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  refine.endTurn();
  const target = { agentId: refine.id, roundId: run()?.stages[0]?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: ["Yes"], text: "" }] });
  await paseo.plugin.call(sendAnswersRpc, target);
  await stop();
  const answer = { picks: [], text: "By post" };
  expect(await paseo.plugin.call(changeAnswerRpc, { ...target, question: 0, answer })).toEqual({
    refused: "This run is stopped. The answer can be changed once it is continued.",
  });
  expect(refine.messages).toHaveLength(1);
});

test("a round that a stopped agent asks is stored, and the agent knows that nobody sees it yet", async ({
  refine,
  stop,
  run,
}) => {
  await stop();
  await refine.hear("What is still open?");
  expect(await refine.callTool("deliverer_ask", { questions: [question("By mail?")] })).toEqual({
    text: "The user stopped this run and sees the questions once they continue it. End your turn. If you need an answer now, ask in your last message.",
  });
  expect(run()?.stages[0]?.agents[0]?.round).toBeNull();
});

test("archiving the run's workspace stops the run, and a restored one shows it as stopped", async ({
  paseo,
  workspaceId,
  refine,
  run,
  badge,
}) => {
  paseo.workspaces.push({ id: "wks_2", directory: paseo.workspace("wks_1").directory });
  const child = await refine.createChild(explore);
  const grandchild = await child.createChild({ ...explore, title: "Look", workspaceId: "wks_2" });
  child.waitFor({ childAgents: 1 });
  child.endTurn();
  await aWhile();
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(() => grandchild.isInTurn).toBe(false);
  await aWhile();
  expect(paseo.notifications).toEqual([]);

  refine.unarchive();
  await aWhile();
  expect(states(run())).toEqual(["stopped", "stopped", "stopped"]);
  expect(run()).toHaveProperty("stopped");
  expect(badge()).toMatchObject({ state: "stopped" });
  expect(refine.messages).toEqual([]);
});

// Its agent reports no longer, and what it reported stays.
test("a report from before the workspace was archived counts after it is restored", async ({
  paseo,
  workspaceId,
  refine,
  run,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  await paseo.archiveWorkspace(workspaceId, { force: true });
  refine.unarchive();
  await expect.poll(() => run()?.stages[0]?.state).toBe("finished");
});

test("archiving another workspace stops nothing", async ({ paseo, refine, run }) => {
  paseo.workspaces.push({ id: "wks_2", directory: paseo.workspace("wks_1").directory });
  await refine.createChild({ ...explore, workspaceId: "wks_2" });
  await paseo.archiveWorkspace("wks_2", { force: true });
  await aWhile();
  expect(refine.isInTurn).toBe(true);
  expect(run()).not.toHaveProperty("stopped");
});
