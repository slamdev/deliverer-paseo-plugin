import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import { continueRunRpc, type RunView, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import { human, system } from "./stand-in/accounts";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { expect, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const explore = { title: "Explore", provider: "fake/large" };

// Time for what must not happen, longer than the plugin takes to catch up.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 800));

const CARRY_ON =
  "A restart of Paseo cut off your last turn. Carry on where you left off. A command that was cut off has to be started again.";
const REMINDER =
  "Your turn ended without a question and without a report. If you need the user, ask with `deliverer_ask`. If this stage is finished, call `deliverer_report`. Otherwise carry on, or end your turn again if you are only waiting for a command that still runs.";

const heard = (...agents: Agent[]) => agents.map(({ messages }) => messages.map(({ text }) => text));

// The agent of a run's first stage in its first turn, and what the Run tab shows.
const test = base.extend<{ refine: Agent; run: () => RunView | null | undefined; states: () => unknown[] }>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
  run: async ({ paseo, workspaceId }, use) =>
    use(() => {
      const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
      close();
      return events[0]?.run;
    }),
  // Of the first stage's agent and its child agents.
  states: async ({ run }, use) =>
    use(() => {
      const [agent] = run()?.stages[0]?.agents ?? [];
      return [agent?.state, ...(agent?.children.map(({ state }) => state) ?? [])];
    }),
});

// Starts a run whose first agent is in its first turn and has not said or done anything.
async function startSilent(paseo: Paseo, workspaceId: string): Promise<Agent> {
  let begin = () => {};
  paseo.promptTakes = new Promise((resolve) => (begin = resolve));
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  refine.isSilent = true;
  begin();
  await expect.poll(() => refine.isInTurn).toBe(true);
  paseo.promptTakes = undefined;
  return refine;
}

test("without Paseo's own setting, every agent that a restart cut off is continued once", async ({
  paseo,
  refine,
  states,
}) => {
  const child = await refine.createChild(explore);
  const done = await refine.createChild({ ...explore, title: "Look" });
  done.endTurn();

  await paseo.restart();
  await expect.poll(() => heard(refine, child, done)).toEqual([[CARRY_ON], [CARRY_ON], []]);
  expect(states()).toEqual(["running", "running", "finished"]);
  // Paseo starts their turns a moment later. Another start of the plugin comes before that.
  await paseo.reloadPlugin();
  await aWhile();
  refine.startTurn();
  child.startTurn();
  await aWhile();
  expect(heard(refine, child, done)).toEqual([[CARRY_ON], [CARRY_ON], []]);
  expect(states()).toEqual(["running", "running", "finished"]);
});

// Its earlier turn has ended, so only the later one tells that it was at work.
test("an agent that a restart cuts off in a later turn is continued too", async ({ paseo, refine, states }) => {
  const child = await refine.createChild(explore);
  child.endTurn();
  child.startTurn();
  await paseo.restart();
  expect(states()[1]).toBe("running");
  await expect.poll(() => heard(child)).toEqual([[CARRY_ON]]);
});

test("with Paseo's own setting, Paseo continues them and the plugin sends nothing", async ({
  paseo,
  refine,
  states,
}) => {
  paseo.config.resumeOnStartup = true;
  const child = await refine.createChild(explore);
  await paseo.restart();
  await aWhile();
  expect([refine.resumed, child.resumed]).toEqual([1, 1]);
  expect(heard(refine, child)).toEqual([[], []]);
  expect(states()).toEqual(["running", "running"]);
});

test("a reload of the plugin continues nobody", async ({ paseo, refine, states }) => {
  const child = await refine.createChild(explore);
  await paseo.reloadPlugin();
  await aWhile();
  expect(heard(refine, child)).toEqual([[], []]);
  expect(states()).toEqual(["running", "running"]);
});

for (const resumeOnStartup of [false, true]) {
  test(`agents of a stopped run stay stopped, with Paseo's own setting ${resumeOnStartup ? "on" : "off"}`, async ({
    paseo,
    workspaceId,
    refine,
    states,
  }) => {
    paseo.config.resumeOnStartup = resumeOnStartup;
    const child = await refine.createChild(explore);
    paseo.cannotStop = "The agent did not answer";
    await paseo.plugin.call(stopRunRpc, { workspaceId });
    await expect.poll(() => paseo.cannotStop && states()).toEqual(["stopped", "stopped"]);
    paseo.cannotStop = undefined;
    await paseo.restart();
    await aWhile();
    expect(heard(refine, child)).toEqual([[], []]);
    expect([refine.isInTurn, child.isInTurn]).toEqual([false, false]);
    expect(states()).toEqual(["stopped", "stopped"]);

    await refine.hear("What were you doing?");
    await aWhile();
    expect(refine.isInTurn).toBe(true);
  });
}

// Paseo says that it waits for nothing, until the child agent works again.
test("an agent whose child agent was cut off goes on waiting for it", async ({ paseo, refine, states }) => {
  const child = await refine.createChild(explore);
  const grandchild = await child.createChild({ ...explore, title: "Look" });
  child.waitFor({ childAgents: 1 });
  child.endTurn();
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  await paseo.restart();
  await expect.poll(() => heard(refine, child, grandchild)).toEqual([[], [], [CARRY_ON]]);
  await aWhile();
  expect(heard(refine, child, grandchild)).toEqual([[], [], [CARRY_ON]]);
  expect(states()).toEqual(["running", "running", "running"]);
  expect(paseo.notifications).toEqual([]);
});

for (const how of ["reload of the plugin", "restart of Paseo"]) {
  test(`parents wait for a child agent at a usage limit at every depth, also after a ${how}`, async ({
    paseo,
    refine,
    states,
  }) => {
    const again = () => (how === "restart of Paseo" ? paseo.restart() : paseo.reloadPlugin());
    const child = await refine.createChild(explore);
    const grandchild = await child.createChild({ ...explore, title: "Look" });
    grandchild.endTurn({ kind: "failed", error: { message: "You've hit your limit", code: "rate_limit" } });
    child.endTurn();
    refine.endTurn();
    await aWhile();
    expect(states()).toEqual(["running", "running", "failed"]);
    await again();
    expect(states()).toEqual(["running", "running", "failed"]);
    await aWhile();
    expect(states()).toEqual(["running", "running", "failed"]);
    expect(heard(refine, child, grandchild)).toEqual([[], [], []]);
    expect(paseo.notifications).toEqual([]);
  });
}

test("an agent that waited for a background command is reminded, also if it was before", async ({
  paseo,
  refine,
  states,
}) => {
  refine.waitFor({ commands: 1 });
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([[REMINDER]]);
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  await paseo.restart();
  await expect.poll(() => heard(refine)).toEqual([[REMINDER, REMINDER]]);
  expect(states()).toEqual(["running"]);
  expect(paseo.notifications).toEqual([]);

  refine.startTurn();
  refine.endTurn();
  await paseo.restart();
  await aWhile();
  expect(heard(refine)).toEqual([[REMINDER, REMINDER]]);
  expect(states()).toEqual(["waiting"]);
});

const briefing = "https://github.com/slamdev/newsletter/issues/7";
const ACCEPTED = { text: "Accepted. The run moves on without you. End your turn." };
const AGAIN = { text: "This was already accepted. End your turn." };
const TOOLS = ["deliverer_skill", "deliverer_ask", "deliverer_report"];

test("a stage that finished while the plugin was away starts the next one, once", async ({ paseo, refine }) => {
  expect(await refine.callTool("deliverer_report", { briefing })).toEqual(ACCEPTED);
  await paseo.reloadPlugin(() => refine.endTurn());
  const spec = await paseo.waitForAgent("Spec");
  await paseo.reloadPlugin();
  await aWhile();
  expect(paseo.agents).toEqual([refine, spec]);
  expect(spec.tools.toSorted()).toEqual(TOOLS.toSorted());
});

// Paseo already knows how it ended, and calls no hook yet.
test("a turn that ends between the plugin's first look and its first hook counts", async ({ paseo, refine }) => {
  await refine.callTool("deliverer_report", { briefing });
  await paseo.reloadPlugin(undefined, () => refine.endTurn());
  expect((await paseo.waitForAgent("Spec")).tools.toSorted()).toEqual(TOOLS.toSorted());
});

test("a report whose answer was cut off is accepted again, and the run moves on once", async ({ paseo, refine }) => {
  await refine.callTool("deliverer_report", { briefing });
  await paseo.restart();
  await expect.poll(() => heard(refine)).toEqual([[CARRY_ON]]);
  // The run waits for the turn in which it goes on.
  await aWhile();
  expect(paseo.agents).toEqual([refine]);

  refine.startTurn();
  expect(await refine.callTool("deliverer_report", { briefing })).toEqual(AGAIN);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  await aWhile();
  expect(paseo.agents).toEqual([refine, spec]);
});

test("a turn that failed while the plugin was away fails its stage", async ({ paseo, refine, run }) => {
  const message = "You've hit your limit";
  await paseo.reloadPlugin(() => refine.endTurn({ kind: "failed", error: { message } }));
  expect(run()?.stages[0]).toMatchObject({ state: "failed", agents: [{ failure: [{ detail: message }] }] });
});

test("an agent that stopped without a question while the plugin was away is reminded", async ({ paseo, refine }) => {
  await paseo.reloadPlugin(() => {
    refine.endTurn();
    refine.startTurn();
    refine.endTurn();
  });
  await expect.poll(() => heard(refine)).toEqual([[REMINDER]]);
});

// Paseo names no turn to the hook for some that an agent began by itself.
test("a turn whose id only Paseo knows doesn't count twice", async ({ paseo, refine, states }) => {
  await aWhile();
  refine.endTurn({ kind: "canceled", reason: "Interrupted" }, { withoutId: true });
  await expect.poll(states).toEqual(["waiting"]);
  await aWhile();
  await paseo.reloadPlugin();
  await aWhile();
  expect(states()).toEqual(["waiting"]);
  expect(heard(refine)).toEqual([[]]);
});

const question = (title: string) => ({ title, body: "Decide this", recommended: "Yes" });

// Asks two questions, answers the first one, and returns what names the round.
async function askTwo(paseo: Paseo, agent: Agent, run: () => RunView | null | undefined) {
  await agent.callTool("deliverer_ask", { questions: [question("By mail?"), question("In the footer?")] });
  const target = { agentId: agent.id, roundId: run()?.stages[0]?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: [], text: "By post" }, null] });
  return target;
}

test("an open question round and its drafts are there after a restart", async ({ paseo, refine, run, states }) => {
  const target = await askTwo(paseo, refine, run);
  refine.endTurn();
  const before = run()?.stages[0]?.agents[0]?.round;
  await paseo.restart();
  await aWhile();
  expect(run()?.stages[0]?.agents[0]?.round).toEqual(before);
  expect(before?.answers[0]).toEqual({ picks: [], text: "By post" });
  expect(states()).toEqual(["waiting"]);
  expect(heard(refine)).toEqual([[]]);
  expect(await paseo.plugin.call(sendAnswersRpc, target)).toEqual({ refused: null });
  expect(heard(refine)).toEqual([[expect.stringContaining("By post")]]);
});

const never = new Promise<void>(() => {});

for (const [when, field] of [
  ["before Paseo had them", "sendTakes"],
  ["before Paseo could confirm them", "sendAnswerTakes"],
] as const) {
  test(`answers that a reload cut off ${when} reach the agent once`, async ({ paseo, refine, run }) => {
    const target = await askTwo(paseo, refine, run);
    refine.endTurn();
    paseo[field] = never;
    const sending = paseo.plugin.call(sendAnswersRpc, target).catch(() => {});
    await expect.poll(() => run()?.stages[0]?.agents[0]?.round).toBeNull();
    await paseo.reloadPlugin(() => (paseo[field] = undefined));
    await sending;
    await expect.poll(() => heard(refine)).toEqual([[expect.stringContaining("By post")]]);
    await paseo.reloadPlugin();
    await aWhile();
    expect(heard(refine)).toEqual([[expect.stringContaining("By post")]]);
    expect(run()?.stages[0]?.agents[0]?.round).toBeNull();
  });
}

test("answers that still don't arrive after a restart can be sent again", async ({ paseo, refine, run, states }) => {
  const target = await askTwo(paseo, refine, run);
  refine.endTurn();
  paseo.sendTakes = never;
  const sending = paseo.plugin.call(sendAnswersRpc, target).catch(() => {});
  await paseo.restart(() => {
    paseo.sendTakes = undefined;
    paseo.cannotSend = "The provider is switched off";
  });
  await sending;
  await expect.poll(() => run()?.stages[0]?.agents[0]?.round).toMatchObject({ id: target.roundId });
  expect(states()).toEqual(["waiting"]);
});

for (const how of ["reload of the plugin", "restart of Paseo"]) {
  test(`a stage whose agent was being created during a ${how} gets one agent`, async ({ paseo, refine, states }) => {
    await refine.callTool("deliverer_report", { briefing });
    let start = () => {};
    paseo.createTakes = new Promise((resolve) => (start = resolve));
    refine.endTurn();
    await expect.poll(() => paseo.creations.size).toBe(2);
    if (how === "restart of Paseo") {
      paseo.createTakes = undefined;
      await paseo.restart();
    } else {
      await paseo.reloadPlugin();
      start();
    }
    const spec = await paseo.waitForAgent("Spec");
    await aWhile();
    expect(paseo.agents).toEqual([refine, spec]);
    expect(spec.isInTurn).toBe(true);
    expect(spec.tools.toSorted()).toEqual(TOOLS.toSorted());
    expect(states()).toEqual(["finished"]);
    expect(paseo.notifications).toEqual([]);
  });
}

// Whether Paseo still knows it or not, the human sees no second one.
test("an agent that Paseo created without giving it its first prompt is replaced after a restart", async ({
  paseo,
  refine,
  run,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  paseo.promptTakes = never;
  refine.endTurn();
  const unused = await paseo.waitForAgent("Spec");
  paseo.promptTakes = undefined;
  await paseo.restart();
  await expect.poll(() => paseo.agents).toHaveLength(3);
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.isInTurn).toBe(true);
  expect(unused.snapshot.archivedAt).not.toBeNull();
  expect(run()?.stages[1]?.agents.map(({ id }) => id)).toEqual([spec.id]);
});

test("a child agent that was created while the plugin was away belongs to the run", async ({
  paseo,
  workspaceId,
  refine,
  states,
}) => {
  await paseo.reloadPlugin(async () => {
    const workspace = refine.createWorkspace("sign-up");
    const child = await refine.createChild({ ...explore, workspaceId: workspace.id });
    await child.createChild({ ...explore, title: "Look" });
  });
  expect(states()).toEqual(["running", "running", "running"]);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(() => paseo.workspaces).toEqual([]);
});

test("a workspace that was archived while the plugin was away stops its run and is cleared", async ({
  paseo,
  workspaceId,
  refine,
  run,
}) => {
  const workspace = refine.createWorkspace("sign-up");
  const child = await refine.createChild({ ...explore, workspaceId: workspace.id });
  const elsewhere = { id: "wks_2", directory: paseo.workspace(workspaceId).directory };
  paseo.workspaces.push(elsewhere);
  const other = await child.createChild({ ...explore, title: "Look", workspaceId: "wks_2" });
  await paseo.restart(() => paseo.archiveWorkspace(workspaceId, { force: true }));
  await expect.poll(() => paseo.workspaces).toEqual([elsewhere]);
  await aWhile();
  expect(run()?.stopped).toEqual({ notStopped: [] });
  expect(heard(refine, child, other)).toEqual([[], [], []]);
  expect(paseo.notifications).toEqual([]);
});

// Implement archives the workspace of a merged implementer and starts the next one, for example.
test("a child agent that Paseo created without the plugin is added also beside ones whose folders are gone", async ({
  paseo,
  refine,
  run,
}) => {
  await paseo.reloadPlugin(async () => {
    const start = async (branch: string) => {
      const { id } = refine.createWorkspace(branch);
      const child = await refine.createChild({ ...explore, title: branch, workspaceId: id });
      child.endTurn();
      return child;
    };
    const archived = await start("sign-up");
    await start("leave");
    await refine.createChild({ ...explore, title: "Look" });
    rmSync(paseo.workspace("wks_leave").directory, { recursive: true });
    const { directory } = paseo.workspace(archived.workspaceId);
    paseo.workspaces.splice(paseo.workspaces.indexOf(paseo.workspace(archived.workspaceId)), 1);
    rmSync(directory, { recursive: true });
  });
  const names = () => run()?.stages[0]?.agents[0]?.children.map(({ name }) => name);
  await expect.poll(names).toEqual(["sign-up", "leave", "Look"]);
});

// It reads the setting when it stops, so the human's change comes too late for it.
test("the plugin continues an agent that Paseo should have continued and did not", async ({
  paseo,
  refine,
  states,
  pass,
}) => {
  await paseo.restart(() => (paseo.config.resumeOnStartup = true));
  await pass(0);
  await aWhile();
  await pass(50);
  await aWhile();
  expect(heard(refine)).toEqual([[]]);
  await pass(15);
  await expect.poll(() => heard(refine)).toEqual([[CARRY_ON]]);
  expect(states()).toEqual(["running"]);
});

// For example with Paseo's own tool for that. No hook tells of the end of the turn.
test("a child agent that was closed in the middle of a turn has ended", async ({ refine, states, pass }) => {
  const child = await refine.createChild(explore);
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  await expect.poll(states).toEqual(["running", "running"]);
  await pass(0);
  child.close();
  refine.waitFor({});
  await pass(35);
  await expect.poll(() => states()[1]).toBe("stopped");
  await expect.poll(() => heard(refine)).toEqual([[REMINDER]]);
});

// Paseo looks after both itself, so neither ends with it.
test("a restart of Paseo wakes no agent that watches a pull request and has a heartbeat", async ({
  paseo,
  refine,
  states,
}) => {
  refine.waitFor({ watches: 1, heartbeats: 1 });
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([[REMINDER]]);
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  await paseo.restart();
  await aWhile();
  expect(heard(refine)).toEqual([[REMINDER]]);
  expect(states()).toEqual(["running"]);
  expect(paseo.notifications).toEqual([]);
});

test("a child agent that was archived at work stays finished after its stage, also when the plugin starts again", async ({
  paseo,
  refine,
  states,
}) => {
  const child = await refine.createChild(explore);
  child.archive();
  await refine.callTool("deliverer_report", { briefing });
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  await expect.poll(states).toEqual(["finished", "finished"]);
  await paseo.reloadPlugin();
  await aWhile();
  expect(states()).toEqual(["finished", "finished"]);
});

test("one agent that Paseo can't look up keeps no other from going on", async ({ paseo, refine, states }) => {
  paseo.cannotLookUp = await refine.createChild(explore);
  await paseo.restart();
  await expect.poll(() => heard(refine)).toEqual([[CARRY_ON]]);
  expect(states()[0]).toBe("running");
});

// Paseo calls the hook first, and the plugin takes its second look between the two.
test("a turn whose end the plugin knows only from the hook stays ended", async ({ paseo, refine, states }) => {
  await paseo.reloadPlugin();
  paseo.tellsLate = true;
  refine.endTurn({ kind: "failed", error: { message: "Please log in" } });
  await aWhile();
  expect(states()).toEqual(["failed"]);
});

test("an answer of Paseo that is older than its news doesn't count", async ({ paseo, refine, states }) => {
  await paseo.reloadPlugin();
  let answerNow = () => {};
  paseo.lookUpTakes = new Promise((resolve) => (answerNow = resolve));
  await aWhile();
  refine.endTurn({ kind: "failed", error: { message: "Please log in" } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  answerNow();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(states()).toEqual(["failed"]);
});

// An error that nobody catches would end the plugin's process, and with it every run.
test("the plugin outlives a run that can't be stored", async ({ paseo, refine }) => {
  await refine.callTool("deliverer_report", { briefing });
  let start = () => {};
  paseo.createTakes = new Promise((resolve) => (start = resolve));
  refine.endTurn();
  await expect.poll(() => paseo.creations.size).toBe(2);
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    rmSync(path.join(paseo.dataDir, "runs"), { recursive: true });
    start();
    await expect.poll(() => logged.mock.calls.flat().map(String).join()).toContain("ENOENT");
    await aWhile();
    // The hook of the agent's start is one of those that could not store it.
    for (const error of paseo.hookErrors.splice(0)) expect(String(error)).toContain("ENOENT");
  } finally {
    logged.mockRestore();
  }
});

// Its chat shows the first prompt, but Claude forgets one that is cut off at once.
test("an agent that a restart cut off before it did anything is replaced by one with the same prompt", async ({
  paseo,
  workspaceId,
}) => {
  const refine = await startSilent(paseo, workspaceId);
  await paseo.restart();
  await expect.poll(() => paseo.agents).toHaveLength(2);
  expect(paseo.agents[1]?.created.prompt).toBe(refine.created.prompt);
  await expect.poll(() => refine.snapshot.archivedAt).not.toBeNull();
  expect(heard(refine)).toEqual([[]]);
});

test("what the human wrote to such an agent stands in the prompt of the one in its place", async ({
  paseo,
  workspaceId,
}) => {
  const refine = await startSilent(paseo, workspaceId);
  await refine.hear("Only for members", { into: "running turn" });
  await paseo.restart();
  await expect.poll(() => paseo.agents).toHaveLength(2);
  const prompt = paseo.agents[1]?.created.prompt ?? "";
  expect(prompt.startsWith(refine.created.prompt ?? "-")).toBe(true);
  expect(prompt).toContain("Only for members");
});

test("an agent that took the place of another one and is cut off goes on, and is not reminded", async ({
  paseo,
  workspaceId,
}) => {
  await startSilent(paseo, workspaceId);
  await paseo.restart();
  await expect.poll(() => paseo.agents[1]?.isInTurn).toBe(true);
  await paseo.restart();
  await aWhile();
  expect(paseo.agents.slice(1).map((agent) => heard(agent))).toEqual([[[CARRY_ON]]]);
});

// Paseo says "idle" of it then, and never continues it.
test("an agent that was about to begin when Paseo crashed is started anew", async ({ paseo, workspaceId, pass }) => {
  paseo.promptTakes = never;
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  paseo.promptTakes = undefined;
  await pass(0);
  await paseo.restart(() => (refine.seemsIdle = true));
  await pass(1);
  await aWhile();
  await pass(100);
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  await pass(30);
  await expect.poll(() => paseo.agents).toHaveLength(2);
  expect(paseo.agents[1]?.created.prompt).toBe(refine.created.prompt);
});

test("an agent in a turn that Paseo takes for idle after a crash goes on", async ({ paseo, refine, pass }) => {
  await pass(0);
  await paseo.restart(() => (refine.seemsIdle = true));
  await pass(1);
  await aWhile();
  await pass(50);
  await aWhile();
  expect(heard(refine)).toEqual([[]]);
  await pass(15);
  await expect.poll(() => heard(refine)).toEqual([[CARRY_ON]]);
});

// Paseo calls such a turn completed also when the human stopped it.
test("no reminder follows a turn that Claude began by itself and that ended while the plugin was away", async ({
  paseo,
  refine,
}) => {
  await paseo.reloadPlugin(() => {
    refine.endTurn();
    refine.startTurn(system, { byItself: true });
    refine.endTurn();
  });
  await aWhile();
  expect(heard(refine)).toEqual([[]]);
});

for (const last of ["Claude began by itself", "answered the human"]) {
  test(`an agent whose command a restart ended is reminded also after a turn that ${last}`, async ({
    paseo,
    refine,
  }) => {
    refine.waitFor({ commands: 1 });
    refine.endTurn();
    await expect.poll(() => heard(refine)).toEqual([[REMINDER]]);
    refine.startTurn();
    refine.endTurn();
    await aWhile();
    if (last === "answered the human") await refine.hear("Is it done?");
    else refine.startTurn(system, { byItself: true });
    refine.endTurn();
    await aWhile();
    await paseo.restart(() => refine.waitFor({}));
    await expect.poll(() => heard(refine)).toEqual([[REMINDER, REMINDER]]);
  });
}

test("a restart sets no agent to work that the human stopped before it began", async ({
  paseo,
  workspaceId,
  states,
}) => {
  paseo.promptTakes = never;
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  await expect.poll(states).toEqual(["running"]);
  await paseo.apiOf(human).agents.ref(refine.id).cancel();
  await expect.poll(states).toEqual(["waiting"]);
  paseo.promptTakes = undefined;
  await paseo.restart();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  expect(refine.snapshot.archivedAt).toBeNull();
  expect(heard(refine)).toEqual([[]]);
});

test("a restart starts nobody anew in a stopped run", async ({ paseo, workspaceId, states }) => {
  paseo.promptTakes = never;
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  await expect.poll(states).toEqual(["running"]);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  paseo.promptTakes = undefined;
  await paseo.restart();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  expect(refine.snapshot.archivedAt).toBeNull();
  expect(states()).toEqual(["stopped"]);
});

// Only the agent that wrote it knows what it was to do.
test("an agent hears which child agent a restart cut off before it got its task", async ({ paseo, refine, states }) => {
  paseo.promptTakes = never;
  refine.createChild(explore).catch(() => {});
  const child = await paseo.waitForAgent("Explore");
  await expect.poll(states).toEqual(["running", "running"]);
  paseo.promptTakes = undefined;
  await paseo.restart();
  await expect.poll(() => heard(refine)[0]).toHaveLength(2);
  expect(heard(refine)[0]).toEqual([
    CARRY_ON,
    expect.stringContaining("stopped before they got their task, and are gone: Explore."),
  ]);
  await expect.poll(() => child.snapshot.archivedAt).not.toBeNull();
  await expect.poll(states).toEqual(["running", "failed"]);
});

// Nothing but its id tells of that turn, and only while the run is stopped.
test("a child agent whose only turn went by without the plugin in a stopped run has finished once the run goes on", async ({
  paseo,
  workspaceId,
  refine,
  states,
}) => {
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  await paseo.reloadPlugin(async () => (await refine.createChild(explore)).endTurn());
  await aWhile();
  expect(states()).toEqual(["stopped", "stopped"]);
  await paseo.reloadPlugin();
  await aWhile();
  expect(states()).toEqual(["stopped", "stopped"]);
  expect(refine.messages).toHaveLength(0);

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => refine.messages).toHaveLength(1);
  expect(states()).toEqual(["running", "finished"]);
  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => heard(refine).flat().at(-1)).toBe(REMINDER);
  await paseo.reloadPlugin();
  await aWhile();
  expect(states()).toEqual(["running", "finished"]);
});

// Paseo's news of an end doesn't say that the turn was canceled. Right after a start, it can come before the hook.
test("a child agent whose turn was canceled in a stopped run stays stopped once the run goes on", async ({
  paseo,
  workspaceId,
  refine,
  states,
}) => {
  const child = await refine.createChild(explore);
  child.endTurn();
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  // The plugin would end it itself.
  paseo.cannotStop = "This agent hangs";
  const outcome = { kind: "canceled", reason: "Interrupted" } as const;
  await paseo.reloadPlugin(
    () => child.startTurn(human),
    () => child.endTurn(outcome),
  );
  paseo.emit("agent.turn.after", { agent: child.forHooks, turnId: child.snapshot.lastSettledTurnId ?? null, outcome });
  paseo.cannotStop = undefined;
  await aWhile();
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => refine.messages).toHaveLength(1);
  expect(states()).toEqual(["running", "stopped"]);
});

// That version finds out about a turn that it missed only while the stored id differs from the one that Paseo names.
test("an older version of the plugin still finds out about turns that went by in a stopped run", async ({
  paseo,
  workspaceId,
  refine,
}) => {
  const worked = await refine.createChild(explore);
  worked.endTurn();
  const heardOf = worked.snapshot.lastSettledTurnId;
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  await paseo.reloadPlugin(async () => {
    worked.startTurn(human);
    worked.endTurn();
    (await refine.createChild(explore)).endTurn();
  });
  await aWhile();
  await paseo.stopPlugin();
  const [agent] = JSON.parse(readFileSync(path.join(paseo.dataDir, "runs", `${workspaceId}.json`), "utf8")).agents;
  expect(agent.children.map(({ endedTurnId }: { endedTurnId?: string }) => endedTurnId)).toEqual([heardOf, undefined]);
});

// That version takes the stop back without a word about such a turn, and can store a later end without a new id.
test.for([
  { noted: undefined, state: "finished" },
  { noted: { kind: "canceled" }, state: "stopped" },
])(
  "a child agent whose only turn went by in a stopped run is $state after an older version continued the run and noted $noted.kind",
  async ({ noted, state }, { paseo, workspaceId, refine, states }) => {
    await paseo.plugin.call(stopRunRpc, { workspaceId });
    await expect.poll(() => refine.isInTurn).toBe(false);
    await paseo.reloadPlugin(async () => (await refine.createChild(explore)).endTurn());
    await aWhile();
    await paseo.reloadPlugin(() => {
      const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
      const stored = JSON.parse(readFileSync(file, "utf8"));
      delete stored.stopped;
      stored.agents[0].children[0].lastTurn = noted;
      writeFileSync(file, JSON.stringify(stored));
    });
    await aWhile();
    expect(states()[1]).toBe(state);

    await paseo.plugin.call(stopRunRpc, { workspaceId });
    await paseo.plugin.call(continueRunRpc, { workspaceId });
    await expect.poll(() => refine.messages).toHaveLength(1);
    expect(states()[1]).toBe(state);
  },
);

// That version keeps what this one stored of the earlier turn.
test("a later turn that an older version of the plugin noted counts, and not the one that went by before", async ({
  paseo,
  workspaceId,
  refine,
  run,
}) => {
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  let child: Agent | undefined;
  await paseo.reloadPlugin(async () => {
    child = await refine.createChild(explore);
    child.endTurn();
  });
  await aWhile();
  await paseo.reloadPlugin(() => {
    child?.startTurn(human);
    child?.endTurn({ kind: "failed", error: { message: "Overloaded" } });
    const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
    const stored = JSON.parse(readFileSync(file, "utf8"));
    Object.assign(stored.agents[0].children[0], {
      endedTurnId: child?.snapshot.lastSettledTurnId,
      lastTurn: { kind: "failed", message: "Overloaded" },
    });
    writeFileSync(file, JSON.stringify(stored));
  });
  await aWhile();
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  // Only one that failed is continued.
  await expect.poll(() => child?.messages).toHaveLength(1);
  expect(run()?.stages[0]?.agents[0]?.children[0]?.state).toBe("running");
});

// The end of its last stage takes the stop back, because that came too late.
test("a child agent whose only turn went by without the plugin has finished once the stopped run has ended", async ({
  paseo,
  workspaceId,
  run,
}) => {
  const spec = { spec: "https://github.com/slamdev/newsletter/issues/8" };
  const tickets = [{ reference: "https://github.com/slamdev/newsletter/issues/9", title: "Visitors sign up" }];
  const code = { branch: "newsletter" };
  const reports = {
    Refine: { briefing: "https://github.com/slamdev/newsletter/issues/7" },
    Spec: { ...spec, title: "Visitors get the newsletter" },
    Trim: spec,
    Tickets: { tickets },
    Implement: code,
    Settle: code,
  };
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  for (const [stage, report] of Object.entries(reports)) {
    const agent = await paseo.waitForAgent(stage);
    await agent.callTool("deliverer_report", report);
    agent.endTurn();
  }
  const pr = await paseo.waitForAgent("PR");
  await pr.callTool("deliverer_report", code);
  paseo.cannotStop = "This agent hangs";
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.reloadPlugin(async () => {
    (await pr.createChild(explore)).endTurn();
    pr.endTurn();
  });
  await expect.poll(() => run()?.summary).toBeTruthy();
  const shown = run()?.stages.find(({ name }) => name === "PR")?.agents[0];
  expect(shown).toMatchObject({ state: "finished", children: [{ state: "finished" }] });
});

test("an agent whose failed turn was followed by one without the plugin in a stopped run counts by that one once the run goes on", async ({
  paseo,
  workspaceId,
  refine,
  run,
  states,
}) => {
  refine.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  await expect.poll(states).toEqual(["failed"]);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.reloadPlugin(() => {
    refine.startTurn(human);
    refine.endTurn();
  });
  await aWhile();
  expect(run()?.stages[0]?.agents[0]).toMatchObject({ state: "stopped", failure: [{ detail: "Overloaded" }] });
  expect(refine.messages).toHaveLength(0);

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  // It needs no word that its last turn failed.
  await expect.poll(() => heard(refine)).toEqual([[REMINDER]]);
});

test("a child agent that a woken agent of a stopped run started without the plugin is stopped too", async ({
  paseo,
  workspaceId,
  refine,
  states,
}) => {
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  let child: Agent | undefined;
  await paseo.reloadPlugin(async () => {
    refine.startTurn();
    child = await refine.createChild(explore);
  });
  await expect.poll(() => [refine.isInTurn, child?.isInTurn]).toEqual([false, false]);
  expect(states()).toEqual(["stopped", "stopped"]);
});

test("a child agent that is closed before its first turn has ended", async ({ paseo, refine, states, pass }) => {
  paseo.promptTakes = never;
  refine.createChild(explore).catch(() => {});
  const child = await paseo.waitForAgent("Explore");
  await expect.poll(states).toEqual(["running", "running"]);
  await aWhile();
  await pass(0);
  child.close();
  refine.endTurn();
  await pass(36);
  await expect.poll(() => states()[1]).toBe("stopped");
  await expect.poll(() => heard(refine)).toEqual([[REMINDER]]);
});

test("a child agent that its parent ended for good stays ended after a stop and Continue", async ({
  paseo,
  workspaceId,
  refine,
  states,
}) => {
  const child = await refine.createChild(explore);
  child.close({ by: refine });
  await expect.poll(states).toEqual(["running", "stopped"]);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => heard(refine)[0]).toHaveLength(1);
  await aWhile();
  expect(heard(child)).toEqual([[]]);
});

test("nobody is called for an agent that was closed and then goes on with what the human wrote", async ({
  paseo,
  refine,
  states,
  pass,
}) => {
  await pass(0);
  refine.close();
  await pass(29);
  await refine.write("Go on");
  await pass(3);
  await aWhile();
  expect(states()).toEqual(["running"]);
  refine.startTurn(human);
  await pass(10);
  await aWhile();
  expect(states()).toEqual(["running"]);
  expect(paseo.notifications).toEqual([]);
});

// Nothing is stored any more then, and the next start of the plugin asks for one again.
test("an agent that is about to start when the plugin stops exists once", async ({ paseo, refine }) => {
  await refine.callTool("deliverer_report", { briefing });
  let read = () => {};
  paseo.settingsTake = new Promise((resolve) => (read = resolve));
  refine.endTurn();
  await aWhile();
  const asked = paseo.creations.size;
  paseo.stopTakes = new Promise((resolve) => setTimeout(resolve, 200));
  const reloaded = paseo.reloadPlugin(() => (paseo.settingsTake = undefined));
  await new Promise((resolve) => setTimeout(resolve, 50));
  read();
  await reloaded;
  await paseo.waitForAgent("Spec");
  await aWhile();
  expect(paseo.creations.size).toBe(asked + 1);
});
