import { changeAnswerRpc, saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import { continueRunRpc, type RunView, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import { expect, fake, settings, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter/issues";
const explore = { title: "Explore", provider: "fake/large" };

// Word for word from the spec.
const STOPPED =
  "The user stopped this run and has now continued it. Carry on where you left off. A command that was cut off has to be started again.";
const failedWith = (message: string) =>
  `Your last turn failed: ${message}. The user has now continued this run. Carry on where you left off. A command that was cut off has to be started again.`;
const AGENTS_CONTINUE =
  "Your agents were stopped with you and are continuing too. Wait for them instead of starting new ones.";

// Time for what must not happen, longer than the plugin holds a notification back.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

const textsOf = (agent: Agent) => agent.messages.map(({ text }) => text);

const test = base.extend<{
  refine: Agent;
  stop: () => Promise<void>;
  goOn: () => Promise<void>;
  run: () => RunView | null | undefined;
  states: () => (string | undefined)[];
}>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
    await use(await paseo.waitForAgent("Refine"));
  },
  // Until every agent has stopped.
  stop: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(stopRunRpc, { workspaceId });
      await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
    }),
  goOn: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(continueRunRpc, { workspaceId });
    }),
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

test("Continue lets an agent that was stopped in a turn go on", async ({ paseo, refine, stop, goOn, run, states }) => {
  await stop();
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
  expect(run()).not.toHaveProperty("stopped");
  expect(states()).toEqual(["running"]);

  refine.startTurn();
  await aWhile();
  expect(refine.isInTurn).toBe(true);
  expect(paseo.notifications).toEqual([]);
});

test("Continue writes to everyone who waited for a child agent too, and those wait on", async ({
  refine,
  stop,
  goOn,
  states,
}) => {
  const child = await refine.createChild(explore);
  const grandchild = await child.createChild({ ...explore, title: "Look" });
  const done = await refine.createChild({ ...explore, title: "Count" });
  done.endTurn();
  child.waitFor({ childAgents: 1 });
  child.endTurn();
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  await expect.poll(states).toEqual(["running", "running", "running", "finished"]);
  await stop();
  // Paseo no longer counts an agent that was stopped.
  child.waitFor({});
  refine.waitFor({});

  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${AGENTS_CONTINUE}`]);
  expect([child, grandchild, done].map(textsOf)).toEqual([[STOPPED], [STOPPED], []]);
  expect(states()).toEqual(["running", "running", "running", "finished"]);
});

test("Continue writes to an agent that waited for a command", async ({ refine, stop, goOn }) => {
  refine.waitFor({ commands: 1 });
  refine.endTurn();
  // It gets the reminder, and says that it only waits.
  await expect.poll(() => refine.messages).toHaveLength(1);
  refine.startTurn();
  refine.endTurn();
  await stop();
  refine.waitFor({});
  await goOn();
  await expect.poll(() => textsOf(refine).slice(1)).toEqual([STOPPED]);
});

test("an agent that only waited for a reply waits for it again, and hears nothing", async ({
  refine,
  stop,
  goOn,
  states,
}) => {
  refine.endTurn();
  await expect.poll(() => refine.messages).toHaveLength(1);
  await refine.hear("What is a newsletter?");
  refine.endTurn();
  await expect.poll(states).toEqual(["waiting"]);
  await stop();
  expect(states()).toEqual(["stopped"]);
  await goOn();
  await aWhile();
  expect(states()).toEqual(["waiting"]);
  // The reminder of the first turn's end.
  expect(refine.messages).toHaveLength(1);
});

test("an agent that was stopped at work goes on also after it has answered the human", async ({
  refine,
  stop,
  goOn,
}) => {
  await stop();
  await refine.hear("What were you doing?");
  refine.endTurn();
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
});

test("a failed run goes on without a stop, and each agent hears why its turn failed", async ({
  refine,
  goOn,
  states,
}) => {
  const child = await refine.createChild(explore);
  child.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  refine.endTurn({ kind: "failed", error: { message: "Please log in." } });
  await expect.poll(states).toEqual(["failed", "failed"]);
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([`${failedWith("Please log in")}\n\n${AGENTS_CONTINUE}`]);
  expect(textsOf(child)).toEqual([failedWith("You've hit your limit")]);
  expect(states()).toEqual(["running", "running"]);
});

test("an agent that had failed before the stop hears why too", async ({ refine, stop, goOn }) => {
  refine.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await stop();
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([failedWith("You've hit your limit")]);
});

test("an agent that was archived before it reported goes on", async ({ refine, goOn, states }) => {
  refine.endTurn();
  refine.archive();
  await expect.poll(states).toEqual(["failed"]);
  await goOn();
  await expect.poll(() => refine.snapshot.archivedAt).toBeNull();
  expect(textsOf(refine).at(-1)).toBe(STOPPED);
  expect(states()).toEqual(["running"]);
});

const question = (title: string) => ({ title, body: "Decide this", recommended: "Yes" });
const answers = [{ picks: ["Yes"], text: "" }, null];

test("an open question round is open again with its drafts, and its agent hears nothing", async ({
  paseo,
  refine,
  stop,
  goOn,
  run,
  states,
}) => {
  const child = await refine.createChild(explore);
  await refine.callTool("deliverer_ask", { questions: [question("By mail?"), question("In the footer?")] });
  const round = () => run()?.stages[0]?.agents[0]?.round;
  const target = { agentId: refine.id, roundId: round()?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers });
  // Refine is still in its turn.
  await stop();
  expect(round()).toBeNull();

  await goOn();
  await expect.poll(() => textsOf(child)).toEqual([STOPPED]);
  expect(round()).toMatchObject({ id: target.roundId, answers: [answers[0], { picks: [], text: "" }] });
  expect(states()).toEqual(["waiting", "running"]);
  expect(refine.messages).toEqual([]);
});

test.for(["failed", "was archived"])(
  "a round whose agent %s waits for its answers again",
  async (how, { refine, goOn, states }) => {
    await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
    if (how === "failed") refine.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
    else refine.archive();
    await expect.poll(states).toEqual(["failed"]);
    await goOn();
    await expect.poll(states).toEqual(["waiting"]);
    expect(refine.messages).toEqual([]);
  },
);

const briefing = `${forge}/1`;

test("a stage that had reported before the stop moves on to the next one", async ({ paseo, refine, stop, goOn }) => {
  await refine.callTool("deliverer_report", { briefing });
  await stop();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  await goOn();
  const spec = await paseo.waitForAgent("Spec");
  await aWhile();
  expect(paseo.agents).toEqual([refine, spec]);
  expect(refine.messages).toEqual([]);
});

test("a stage that has reported and answers the human moves on after the answer", async ({
  paseo,
  refine,
  stop,
  goOn,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  await stop();
  await refine.hear("What did you publish?");
  await goOn();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  refine.endTurn();
  await paseo.waitForAgent("Spec");
});

// The human has changed an answer, for example, and Refine reworks the briefing while Spec runs.
test("an agent of a finished stage that was stopped in an answer goes on, and moves nothing", async ({
  paseo,
  refine,
  stop,
  goOn,
  states,
}) => {
  const early = await refine.createChild({ ...explore, title: "Count" });
  early.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await refine.callTool("deliverer_report", { briefing });
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  await refine.hear("Look at the footer again");
  const child = await refine.createChild(explore);
  await stop();
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${AGENTS_CONTINUE}`]);
  expect([spec, child, early].map(textsOf)).toEqual([[STOPPED], [STOPPED], []]);
  expect(states()[0]).toBe("finished");

  for (const agent of [child, refine]) {
    agent.startTurn();
    agent.endTurn();
  }
  await stop();
  await goOn();
  await expect.poll(() => textsOf(spec)).toHaveLength(2);
  await aWhile();
  expect(refine.messages).toHaveLength(1);
  expect(paseo.agents).toEqual([refine, early, spec, child]);
});

// Refine has reported, and Spec works in the same worktree.
const finishRefine = async (paseo: { waitForAgent(title: string): Promise<Agent> }, refine: Agent) => {
  await refine.callTool("deliverer_report", { briefing });
  refine.endTurn();
  return paseo.waitForAgent("Spec");
};

test.for<{ what: string; before?: (refine: Agent) => void; after?: (refine: Agent) => void }>([
  { what: "left a command running", before: (refine) => refine.waitFor({ commands: 1 }) },
  { what: "is in a turn that news of a child agent began", before: (refine) => refine.startTurn() },
  { what: "is woken by news of a child agent after the stop", after: (refine) => refine.startTurn() },
])(
  "an agent of a finished stage that $what hears nothing, and neither do its child agents",
  async ({ before, after }, { paseo, refine, stop, goOn }) => {
    const child = await refine.createChild(explore);
    const spec = await finishRefine(paseo, refine);
    await refine.hear("What is a newsletter?");
    refine.endTurn();
    before?.(refine);
    await stop();
    after?.(refine);
    await expect.poll(() => refine.isInTurn).toBe(false);
    await goOn();
    await expect.poll(() => textsOf(spec)).toEqual([STOPPED]);
    await aWhile();
    expect([refine, child].map(textsOf)).toEqual([[], []]);
  },
);

test.for<{ when: string; write: (refine: Agent, stop: () => void) => Promise<void> }>([
  { when: "before the answer has begun", write: (refine, stop) => refine.hear("And the footer?", { meanwhile: stop }) },
  {
    when: "in a turn that news of a child agent began and the human wrote into",
    write: async (refine, stop) => {
      refine.startTurn();
      await refine.hear("And the footer?", { into: "running turn" });
      stop();
    },
  },
])("an agent of a finished stage goes on that was stopped $when", async ({ write }, { paseo, refine, stop, goOn }) => {
  await finishRefine(paseo, refine);
  const stopped: Promise<void>[] = [];
  await write(refine, () => stopped.push(stop()));
  await Promise.all(stopped);
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
});

test.for(["before", "after"])(
  "an agent of a finished stage goes on that was stopped %s it began to rework a changed answer",
  async (when, { paseo, refine, stop, goOn, run }) => {
    await refine.callTool("deliverer_ask", { questions: [{ title: "By mail?", body: "Decide", recommended: "Yes" }] });
    refine.endTurn();
    const roundId = run()?.stages[0]?.agents[0]?.round?.id ?? "";
    const agentId = refine.id;
    const answer = { picks: [], text: "No" };
    await paseo.plugin.call(saveAnswersRpc, { agentId, roundId, answers: [answer] });
    await paseo.plugin.call(sendAnswersRpc, { agentId, roundId });
    refine.startTurn();
    await finishRefine(paseo, refine);
    const change = { agentId, roundId, question: 0, answer: { ...answer, text: "Yes" } };
    expect(await paseo.plugin.call(changeAnswerRpc, change)).toEqual({ refused: null });
    if (when === "after") refine.startTurn();
    await stop();
    await goOn();
    await expect.poll(() => textsOf(refine).slice(2)).toEqual([STOPPED]);
  },
);

test("a ticket agent that the stop cut off after its report hears nothing", async ({
  paseo,
  workspaceId,
  stop,
  goOn,
}) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "complex", work });
  const chart = await paseo.waitForAgent("Chart");
  const [law, page] = ["What does the law ask?", "Which pages are there?"].map((title, index) => ({
    reference: `${forge}/${index + 2}`,
    title,
    type: "research",
  }));
  await chart.callTool("deliverer_report", { map: `${forge}/1`, workable: [law, page] });
  chart.endTurn();
  const agents = [await paseo.waitForAgent(law?.title ?? ""), await paseo.waitForAgent(page?.title ?? "")];
  await agents[0]?.callTool("deliverer_report", { outcome: "closed", workable: [] });
  await stop();
  // News of a child agent.
  agents[0]?.startTurn();
  await expect.poll(() => agents[0]?.isInTurn).toBe(false);
  await goOn();
  await expect.poll(() => agents.map(textsOf)).toEqual([[], [STOPPED]]);
  await aWhile();
  expect(agents.map(textsOf)).toEqual([[], [STOPPED]]);
});

// The settings name a model that the provider has withdrawn, and the human picks another.
test("an agent that could not be started starts with today's settings", async ({ paseo, refine, goOn, stop, run }) => {
  paseo.settings = settings({ default: { ...fake, model: "gone" } });
  await refine.callTool("deliverer_report", { briefing });
  refine.endTurn();
  const spec = () => run()?.stages[1];
  await expect.poll(spec).toMatchObject({ state: "failed" });
  const [reason] = spec()?.agents[0]?.failure ?? [];

  // Nothing is repaired yet.
  await goOn();
  expect(spec()).toMatchObject({ state: "failed", agents: [{ failure: [reason] }] });
  expect(paseo.agents).toEqual([refine]);

  await stop();
  paseo.settings = settings({ default: { ...fake, model: "small" } });
  await goOn();
  const agent = await paseo.waitForAgent("Spec");
  expect(agent.created.config).toMatchObject({ provider: "fake/small" });
  expect(agent.created.prompt).toContain(briefing);
  await expect.poll(spec).toMatchObject({ state: "running", agents: [{ id: agent.id, failure: [], created: true }] });
  expect(agent.messages).toEqual([]);
});

test("an agent that Paseo could not start is started now", async ({ paseo, workspaceId, goOn, states }) => {
  paseo.cannotStart = "spawn fake-agent ENOENT";
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
  await expect.poll(states).toEqual(["failed"]);
  paseo.cannotStart = undefined;
  await goOn();
  await paseo.waitForAgent("Refine");
  await expect.poll(states).toEqual(["running"]);
});

test("an agent that Continue doesn't reach has failed, and Continue can be pressed again", async ({
  paseo,
  refine,
  stop,
  goOn,
  run,
}) => {
  await stop();
  paseo.cannotSend = "The provider is not reachable";
  await goOn();
  await expect
    .poll(() => run()?.stages[0]?.agents[0])
    .toMatchObject({ state: "failed", failure: [{ detail: "The provider is not reachable" }] });
  paseo.cannotSend = undefined;
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([failedWith("The provider is not reachable")]);
});

// The human's last word is the stop, for example on another device.
test.for<{ before: string; how: string }>([
  { before: "failed", how: "is stopped" },
  { before: "stopped", how: "is stopped" },
  { before: "stopped", how: "has its workspace archived" },
])(
  "a $before run that $how while Continue is under way stays stopped, and nobody goes on",
  async ({ before, how }, { paseo, workspaceId, refine, stop, goOn, run }) => {
    const child = await refine.createChild(explore);
    if (before === "stopped") await stop();
    else refine.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
    await expect.poll(() => run()?.stages[0]?.agents[0]?.state).toBe(before);

    let release = () => {};
    paseo.settingsTake = new Promise((resolve) => (release = resolve));
    const continued = goOn();
    if (how === "is stopped") await stop();
    else await paseo.archiveWorkspace(workspaceId, { force: true });
    release();
    await continued;
    await aWhile();
    expect(run()?.stopped).toEqual({ notStopped: [] });
    expect([refine, child].map(textsOf)).toEqual([[], []]);

    paseo.settingsTake = undefined;
    await goOn();
    await expect.poll(() => textsOf(refine)).toHaveLength(1);
  },
);

test("Continue pressed on two devices sends one message", async ({ refine, stop, goOn }) => {
  await stop();
  await Promise.all([goOn(), goOn()]);
  await aWhile();
  expect(textsOf(refine)).toEqual([STOPPED]);
});

// Paseo takes a moment to stop an agent, and loses what it is sent meanwhile.
test("Continue right after the stop reaches an agent once it has stopped", async ({
  paseo,
  workspaceId,
  refine,
  goOn,
  states,
}) => {
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  expect(refine.isInTurn).toBe(true);
  await goOn();
  expect(refine.isInTurn).toBe(false);
  await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
  expect(states()).toEqual(["running"]);
});

// Paseo says so two seconds later, and an agent that hears it only after Continue would start other child agents.
test("the news that its child agents were stopped does not reach an agent that is continued soon after", async ({
  paseo,
  workspaceId,
  refine,
  goOn,
}) => {
  const child = await refine.createChild(explore);
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => child.isInTurn).toBe(false);
  const continued = goOn();
  await new Promise((resolve) => setTimeout(resolve, 2000));
  refine.waitFor({});
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
  expect([refine, child].map(textsOf)).toEqual([[], []]);
  await continued;
  await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${AGENTS_CONTINUE}`]);
  expect(textsOf(child)).toEqual([STOPPED]);
});

test("an agent that could not be stopped just goes on", async ({ paseo, workspaceId, refine, goOn, run }) => {
  paseo.cannotStop = "The agent did not answer";
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => run()?.stopped).toEqual({ notStopped: ["Refine"] });
  await goOn();
  await aWhile();
  expect(refine.messages).toEqual([]);
  expect(refine.isInTurn).toBe(true);
});

test("Continue does nothing in a run that goes on, and not twice after one stop", async ({ refine, stop, goOn }) => {
  await goOn();
  expect(refine.isInTurn).toBe(true);
  expect(refine.messages).toEqual([]);
  await stop();
  await goOn();
  refine.startTurn();
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  refine.endTurn();
  await stop();
  await goOn();
  await aWhile();
  expect(textsOf(refine)).toEqual([STOPPED]);
});

test("answers that a restart cut off in a stopped run go out with Continue, and nothing beside them", async ({
  paseo,
  refine,
  stop,
  goOn,
  run,
}) => {
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  refine.endTurn();
  const roundId = run()?.stages[0]?.agents[0]?.round?.id ?? "";
  const target = { agentId: refine.id, roundId };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: [], text: "By post" }] });
  paseo.sendTakes = new Promise(() => {});
  const sending = paseo.plugin.call(sendAnswersRpc, target).catch(() => {});
  await expect.poll(() => run()?.stages[0]?.agents[0]?.round).toBeNull();
  await stop();
  await paseo.restart(() => (paseo.sendTakes = undefined));
  await sending;
  expect(refine.messages).toEqual([]);
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([expect.stringContaining("By post")]);
  await aWhile();
  expect(refine.messages).toHaveLength(1);
});

test("an agent whose start a restart cut off in a stopped run starts with Continue", async ({
  paseo,
  refine,
  stop,
  goOn,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  paseo.createTakes = new Promise(() => {});
  refine.endTurn();
  await expect.poll(() => paseo.creations.size).toBe(2);
  await stop();
  await paseo.restart(() => (paseo.createTakes = undefined));
  await goOn();
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.isInTurn).toBe(true);
  expect(spec.tools).toContain("deliverer_report");
  await aWhile();
  expect(paseo.agents).toEqual([refine, spec]);
});

test("Continue while Paseo still creates an agent starts no second one", async ({ paseo, refine, stop, goOn }) => {
  await refine.callTool("deliverer_report", { briefing });
  let start = () => {};
  paseo.promptTakes = new Promise((resolve) => (start = resolve));
  refine.endTurn();
  // Paseo has it already, but has not told the plugin.
  const spec = await paseo.waitForAgent("Spec");
  await stop();
  await goOn();
  start();
  await aWhile();
  expect(paseo.agents).toEqual([refine, spec]);
  expect(spec.isInTurn).toBe(true);
});

test("a stage that a restart cut off after its report moves on with Continue", async ({
  paseo,
  refine,
  stop,
  goOn,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  // The message that the restart cut it off doesn't arrive before the stop and the next restart.
  paseo.sendTakes = new Promise(() => {});
  await paseo.restart();
  await expect.poll(() => refine.isInTurn).toBe(false);
  await aWhile();
  await stop();
  await paseo.restart(() => (paseo.sendTakes = undefined));
  await goOn();
  await paseo.waitForAgent("Spec");
  await aWhile();
  expect(refine.messages).toEqual([]);
});
