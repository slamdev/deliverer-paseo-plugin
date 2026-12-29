import { vi } from "vitest";
import { changeAnswerRpc, saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import { continueRunRpc, retryRpc, type RunView, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { agentsContinue, expect, fake, settings, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter/issues";
const explore = { title: "Explore", provider: "fake/large" };

const STOPPED =
  "The user stopped this run and has now continued it. Carry on where you left off. A command that was cut off has to be started again.";
const failedWith = (message: string) =>
  `Your last turn failed: ${message}. The user has now continued this run. Carry on where you left off. A command that was cut off has to be started again.`;

// Time for what must not happen, longer than the plugin holds a notification back.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

// What an agent hears that has asked a question round.
const whileItWaits = (child: Agent) =>
  [
    "The user stopped this run and has now continued it. Your questions are still open, and the answers will reach you in a message of their own. Do not ask them again.",
    agentsContinue(child),
    "See to these agents, and leave everything else as it was. Then end your turn, if that is how you waited before.",
  ].join("\n\n");

const textsOf = (agent: Agent) => agent.messages.map(({ text }) => text);

const hitLimit = (agent: Agent) =>
  agent.endTurn({ kind: "failed", error: { message: "You've hit your limit", code: "rate_limit" } });

const test = base.extend<{
  refine: Agent;
  stop: () => Promise<void>;
  goOn: () => Promise<void>;
  run: () => RunView | null | undefined;
  states: () => (string | undefined)[];
}>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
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

// Lets no message reach this agent, as when its provider is switched off.
function refuseFor(paseo: Paseo, agent: Agent): void {
  const admit = paseo.admitMessage.bind(paseo);
  vi.spyOn(paseo, "admitMessage").mockImplementation(async (request, sender) => {
    if (request.agent.id === agent.id) throw new Error("The provider is switched off");
    await admit(request, sender);
  });
}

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
  await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${agentsContinue(child)}`]);
  const childHears = `${STOPPED}\n\n${agentsContinue(grandchild)}`;
  expect([child, grandchild, done].map(textsOf)).toEqual([[childHears], [STOPPED], []]);
  expect(states()).toEqual(["running", "running", "running", "finished"]);
});

test("Continue after a stop writes to a child agent at its usage limit and to everyone who waited for it", async ({
  refine,
  stop,
  goOn,
  states,
}) => {
  const child = await refine.createChild(explore);
  const grandchild = await child.createChild({ ...explore, title: "Look" });
  hitLimit(grandchild);
  child.endTurn();
  refine.endTurn();
  await expect.poll(states).toEqual(["running", "running", "failed"]);
  await stop();
  expect(states()).toEqual(["stopped", "stopped", "stopped"]);
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${agentsContinue(child)}`]);
  const childHears = `${STOPPED}\n\n${agentsContinue(grandchild)}`;
  expect([child, grandchild].map(textsOf)).toEqual([[childHears], [failedWith("You've hit your limit")]]);
  expect(states()).toEqual(["running", "running", "running"]);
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
  // Nobody stopped them.
  const theirs = agentsContinue(child).replace(
    "were stopped with you and are continuing too",
    "had stopped and are continuing",
  );
  await expect.poll(() => textsOf(refine)).toEqual([`${failedWith("Please log in")}\n\n${theirs}`]);
  expect(textsOf(child)).toEqual([failedWith("You've hit your limit")]);
  expect(states()).toEqual(["running", "running"]);
});

test("the Run tab is told as long as a child agent is stopped at a usage limit", async ({ refine, run }) => {
  const isTold = () => run()?.childAtUsageLimit;
  const child = await refine.createChild(explore);
  const grandchild = await child.createChild({ ...explore, title: "Look" });
  child.endTurn({ kind: "failed", error: { message: "You've hit your limit", code: "server_error" } });
  await aWhile();
  expect(run()).not.toHaveProperty("childAtUsageLimit");

  hitLimit(grandchild);
  await expect.poll(isTold).toBe(true);
  await grandchild.hear("Continue");
  expect(run()).not.toHaveProperty("childAtUsageLimit");
  hitLimit(grandchild);
  await expect.poll(isTold).toBe(true);
  grandchild.archive();
  await expect.poll(isTold).toBeUndefined();

  await child.hear("Continue");
  hitLimit(child);
  await expect.poll(isTold).toBe(true);
  await refine.callTool("deliverer_report", { briefing: `${forge}/1` });
  expect(run()).not.toHaveProperty("childAtUsageLimit");
});

test("a child agent of a replaced agent has nothing to continue at its usage limit", async ({ paseo, refine, run }) => {
  hitLimit(await refine.createChild(explore));
  await expect.poll(() => run()?.childAtUsageLimit).toBe(true);
  await paseo.plugin.call(retryRpc, { agentId: refine.id, withAnswers: false, corrections: [] });
  await expect.poll(() => paseo.agents).toHaveLength(3);
  expect(run()).not.toHaveProperty("childAtUsageLimit");
});

test("Continue brings back a child agent at its usage limit without a stop, and its parent hears nothing", async ({
  refine,
  goOn,
  run,
  states,
}) => {
  const child = await refine.createChild(explore);
  const grandchild = await child.createChild({ ...explore, title: "Look" });
  hitLimit(grandchild);
  await expect.poll(states).toEqual(["running", "running", "failed"]);
  await goOn();
  await expect.poll(() => textsOf(grandchild)).toEqual([failedWith("You've hit your limit")]);
  expect(states()).toEqual(["running", "running", "running"]);
  expect(run()).not.toHaveProperty("childAtUsageLimit");
  await aWhile();
  expect([refine, child].map(textsOf)).toEqual([[], []]);
});

for (const [what, waits] of [
  ["a child agent", { childAgents: 1 }],
  ["a command", { commands: 1 }],
] as const) {
  test(`an agent at its usage limit that waits for ${what} has failed, and Continue brings it back`, async ({
    refine,
    goOn,
    run,
    states,
  }) => {
    const child = await refine.createChild(explore);
    const grandchild = await child.createChild({ ...explore, title: "Look" });
    child.waitFor(waits);
    refine.waitFor({ childAgents: 1 });
    hitLimit(child);
    refine.endTurn();
    await expect.poll(states).toEqual(["running", "failed", "running"]);
    expect(run()?.childAtUsageLimit).toBe(true);
    await goOn();
    await expect.poll(() => textsOf(child)).toEqual([failedWith("You've hit your limit")]);
    expect(states()).toEqual(["running", "running", "running"]);
    expect(run()).not.toHaveProperty("childAtUsageLimit");
    await aWhile();
    expect([refine, grandchild].map(textsOf)).toEqual([[], []]);
  });
}

test("a child agent that Continue could not reach is still stopped at its usage limit", async ({
  paseo,
  refine,
  goOn,
  run,
}) => {
  const child = await refine.createChild(explore);
  hitLimit(child);
  await expect.poll(() => run()?.childAtUsageLimit).toBe(true);
  paseo.cannotSend = "Paseo is busy";
  await goOn();
  await aWhile();
  expect(run()?.childAtUsageLimit).toBe(true);
  paseo.cannotSend = undefined;
  await goOn();
  await expect.poll(() => textsOf(child)).toEqual([failedWith("You've hit your limit")]);
});

// It then begins its next turn by itself.
test("a child agent that hits a usage limit with a message on its way isn't stopped there", async ({
  paseo,
  refine,
  stop,
  goOn,
  run,
  states,
}) => {
  const child = await refine.createChild(explore);
  await stop();
  await child.hear("What were you doing?");
  let answer = () => {};
  paseo.sendTakes = new Promise<void>((resolve) => (answer = resolve));
  await goOn();
  hitLimit(child);
  await expect.poll(states).toEqual(["running", "failed"]);
  expect(run()).not.toHaveProperty("childAtUsageLimit");
  paseo.cannotSend = "Paseo is busy";
  answer();
  await expect.poll(() => run()?.childAtUsageLimit).toBe(true);
});

// Not every provider says why.
test("an agent whose turn failed without a reason hears only that it failed", async ({ refine, goOn, states }) => {
  refine.endTurn({ kind: "failed", error: { message: "" } });
  await expect.poll(states).toEqual(["failed"]);
  await goOn();
  await expect
    .poll(() => textsOf(refine))
    .toEqual([
      "Your last turn failed. The user has now continued this run. Carry on where you left off. A command that was cut off has to be started again.",
    ]);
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

test("an open question round is open again with its drafts, and its agent hears only of its child agents", async ({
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
  await expect.poll(() => textsOf(refine)).toEqual([whileItWaits(child)]);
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
  await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${agentsContinue(child)}`]);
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

// Refine has reported after an answered question round, and Spec works in the same worktree. `change` corrects the answer.
const finished = test.extend<{ change: (text: string) => Promise<void>; spec: Agent }>({
  spec: [
    async ({ paseo, refine, run }, use) => {
      await refine.callTool("deliverer_ask", {
        questions: [{ title: "By mail?", body: "Decide", recommended: "Yes" }],
      });
      refine.endTurn();
      const roundId = run()?.stages[0]?.agents[0]?.round?.id ?? "";
      await paseo.plugin.call(saveAnswersRpc, { agentId: refine.id, roundId, answers: [{ picks: [], text: "No" }] });
      await paseo.plugin.call(sendAnswersRpc, { agentId: refine.id, roundId });
      refine.startTurn();
      await refine.callTool("deliverer_report", { briefing });
      refine.endTurn();
      const spec = await paseo.waitForAgent("Spec");
      refine.messages.length = 0;
      await use(spec);
    },
    { auto: true },
  ],
  change: async ({ paseo, refine, run }, use) =>
    use(async (text) => {
      const roundId = run()?.stages[0]?.agents[0]?.sentRounds[0]?.id ?? "";
      const change = { agentId: refine.id, roundId, question: 0, answer: { picks: [], text } };
      expect(await paseo.plugin.call(changeAnswerRpc, change)).toEqual({ refused: null });
    }),
});
const continuedOnce = expect.stringContaining("Carry on where you left off.");

interface Case {
  refine: Agent;
  paseo: Paseo;
  change: (text: string) => Promise<void>;
}

finished.for<{ what: string; answer: (now: Case) => Promise<unknown> }>([
  {
    what: "reworked the second of two changed answers",
    async answer({ refine, change }) {
      await change("Yes");
      refine.startTurn();
      await change("Perhaps");
      refine.endTurn();
      refine.startTurn();
    },
  },
  {
    what: "reworked an answer that was changed during a reply in the chat",
    async answer({ refine, change }) {
      await refine.hear("Why?");
      await change("Yes");
      refine.endTurn();
      refine.startTurn();
    },
  },
  {
    what: "reworked an answer that was changed during a turn that news of a child agent began",
    async answer({ refine, change }) {
      refine.startTurn();
      await change("Yes");
      refine.endTurn();
      refine.startTurn();
    },
  },
  { what: "had not begun to rework a changed answer", answer: ({ change }) => change("Yes") },
  {
    what: "was in a turn that news of a child agent began and the human wrote into",
    async answer({ refine }) {
      refine.startTurn();
      await refine.hear("And the footer?", { into: "running turn" });
    },
  },
  {
    what: "read what its child agent had found for the human",
    async answer({ refine }) {
      await refine.hear("How many?");
      const child = await refine.createChild(explore);
      refine.waitFor({ childAgents: 1 });
      refine.endTurn();
      await aWhile();
      child.endTurn();
      await aWhile();
      refine.waitFor({});
      refine.startTurn();
    },
  },
  {
    what: "answered in a turn that Paseo itself continued after a restart",
    async answer({ refine, paseo }) {
      paseo.config.resumeOnStartup = true;
      await refine.hear("Why?");
      await paseo.restart();
      await expect.poll(() => refine.isInTurn).toBe(true);
    },
  },
])(
  "a finished agent goes on that $what when the run was stopped",
  async ({ answer }, { paseo, refine, change, spec, stop, goOn }) => {
    await answer({ paseo, refine, change });
    await aWhile();
    await stop();
    refine.messages.length = 0;
    await goOn();
    await expect.poll(() => textsOf(refine)).toEqual([continuedOnce]);
    expect(textsOf(spec).at(-1)).toEqual(continuedOnce);
  },
);

finished(
  "a finished agent and its child agent go on that was looking something up for the human",
  async ({ refine, stop, goOn }) => {
    await refine.hear("How many?");
    const child = await refine.createChild(explore);
    refine.waitFor({ childAgents: 1 });
    refine.endTurn();
    await aWhile();
    await stop();
    refine.waitFor({});
    await goOn();
    await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${agentsContinue(child)}`]);
    expect(textsOf(child)).toEqual([STOPPED]);
  },
);

finished(
  "a finished agent goes on after every stop until its answer is done, also after a reload",
  async ({ paseo, refine, change, stop, goOn }) => {
    await change("Yes");
    refine.startTurn();
    await stop();
    await refine.hear("And the footer?");
    await paseo.reloadPlugin();
    refine.messages.length = 0;
    await goOn();
    await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
    // The reply in the chat ends, and the message has waited behind it.
    refine.endTurn();
    refine.startTurn();
    await aWhile();
    await stop();
    await goOn();
    await expect.poll(() => textsOf(refine)).toEqual([STOPPED, STOPPED]);

    refine.startTurn();
    refine.endTurn();
    await aWhile();
    refine.waitFor({ commands: 1 });
    await stop();
    await goOn();
    await aWhile();
    expect(textsOf(refine)).toEqual([STOPPED, STOPPED]);
  },
);

finished(
  "a reply of a finished agent in a stopped run goes on only if a restart cut it off",
  async ({ paseo, refine, spec, stop, goOn }) => {
    await stop();
    await refine.hear("What is a newsletter?");
    refine.endTurn();
    await aWhile();
    await goOn();
    await expect.poll(() => textsOf(spec)).toEqual([STOPPED]);
    await aWhile();
    expect(textsOf(refine)).toEqual([]);

    await stop();
    await refine.hear("And the footer?");
    await paseo.restart();
    await goOn();
    await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
  },
);

// What it does for nobody could get in the way of the active stage.
finished.for<{ what: string; before?: (refine: Agent) => void; after?: (refine: Agent) => void | Promise<void> }>([
  { what: "left a command running", before: (refine) => refine.waitFor({ commands: 1 }) },
  { what: "is in a turn that news of a child agent began", before: (refine) => refine.startTurn() },
  { what: "is woken by news of a child agent after the stop", after: (refine) => refine.startTurn() },
  {
    what: "left a command running and answered the human after the stop",
    before: (refine) => refine.waitFor({ commands: 1 }),
    async after(refine) {
      refine.waitFor({});
      await refine.hear("Is it still running?");
      refine.endTurn();
    },
  },
])(
  "a finished agent that $what hears nothing, and neither do its child agents",
  async ({ before, after }, { paseo, refine, spec, stop, goOn }) => {
    await refine.hear("What is a newsletter?");
    refine.endTurn();
    await aWhile();
    refine.startTurn();
    const child = await refine.createChild(explore);
    refine.endTurn();
    before?.(refine);
    await stop();
    await after?.(refine);
    await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
    await goOn();
    await expect.poll(() => textsOf(spec)).toEqual([STOPPED]);
    await aWhile();
    expect([refine, child].map(textsOf)).toEqual([[], []]);
  },
);

finished(
  "a changed answer that did not reach a finished agent leaves nothing to go on with",
  async ({ paseo, refine, spec, run, stop, goOn }) => {
    const roundId = run()?.stages[0]?.agents[0]?.sentRounds[0]?.id ?? "";
    const change = { agentId: refine.id, roundId, question: 0, answer: { picks: [], text: "Yes" } };
    paseo.cannotSend = "Paseo is busy";
    expect(await paseo.plugin.call(changeAnswerRpc, change)).toMatchObject({ refused: expect.any(String) });
    paseo.cannotSend = undefined;
    await aWhile();
    refine.waitFor({ commands: 1 });
    await stop();
    await goOn();
    await expect.poll(() => textsOf(spec)).toEqual([STOPPED]);
    await aWhile();
    expect(textsOf(refine)).toEqual([]);
  },
);

test.for(["changes an answer", "writes in the chat"])(
  "a finished agent goes on with what came between its report and the end of that turn: the human %s",
  async (what, { paseo, refine, stop, goOn, run }) => {
    const agentId = refine.id;
    await refine.callTool("deliverer_ask", { questions: [{ title: "By mail?", body: "Decide", recommended: "Yes" }] });
    refine.endTurn();
    const roundId = run()?.stages[0]?.agents[0]?.round?.id ?? "";
    await paseo.plugin.call(saveAnswersRpc, { agentId, roundId, answers: [{ picks: [], text: "No" }] });
    await paseo.plugin.call(sendAnswersRpc, { agentId, roundId });
    refine.startTurn();
    await refine.callTool("deliverer_report", { briefing });
    if (what === "changes an answer") {
      const change = { agentId, roundId, question: 0, answer: { picks: [], text: "Yes" } };
      expect(await paseo.plugin.call(changeAnswerRpc, change)).toEqual({ refused: null });
    } else {
      const message = { text: "Why?", source: "user" as const, activeTurnBehavior: "queue" as const };
      await paseo.admitMessage({ agent: refine.forHooks, messageId: "message-1", ...message });
    }
    refine.endTurn();
    await paseo.waitForAgent("Spec");
    refine.startTurn();
    await aWhile();
    await stop();
    refine.messages.length = 0;
    await goOn();
    await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
  },
);

test("a stage that has reported moves on although Continue doesn't reach its agent", async ({
  paseo,
  refine,
  stop,
  goOn,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  await refine.hear("Look at the footer again");
  await stop();
  paseo.cannotSend = "Paseo is busy";
  await goOn();
  await paseo.waitForAgent("Spec");
});

test("a stage that was stopped in an answer after its report answers first, and then moves on", async ({
  paseo,
  refine,
  stop,
  goOn,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  await refine.hear("Look at the footer again");
  await stop();
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  refine.startTurn();
  refine.endTurn();
  await paseo.waitForAgent("Spec");
});

test("a ticket agent that the stop cut off after its report goes on only with an answer to the human", async ({
  paseo,
  workspaceId,
  stop,
  goOn,
}) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  const tickets = ["What does the law ask?", "Which pages are there?", "Who writes the mails?"].map((title, index) => ({
    reference: `${forge}/${index + 2}`,
    title,
    type: "research",
  }));
  await refine.callTool("deliverer_report", { map: `${forge}/1`, workable: tickets });
  refine.endTurn();
  const agents = await Promise.all(tickets.map(({ title }) => paseo.waitForAgent(title)));
  for (const agent of agents.slice(0, 2)) {
    await agent.callTool("deliverer_report", { outcome: "closed", workable: [] });
  }
  await agents[1]?.hear("Which ones did you count?");
  await stop();
  // News of a child agent.
  agents[0]?.startTurn();
  await expect.poll(() => agents[0]?.isInTurn).toBe(false);
  await goOn();
  await expect.poll(() => agents.map(textsOf)).toEqual([[], [STOPPED], [STOPPED]]);
  await aWhile();
  expect(agents.map(textsOf)).toEqual([[], [STOPPED], [STOPPED]]);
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
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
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
  await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${agentsContinue(child)}`]);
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
  paseo.createTakes = new Promise((resolve) => (start = resolve));
  const asked = paseo.creations.size;
  refine.endTurn();
  await expect.poll(() => paseo.creations.size).toBe(asked + 1);
  await stop();
  await goOn();
  start();
  const spec = await paseo.waitForAgent("Spec");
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

// Paseo drops the first prompt when it stops an agent that is still starting.
test("an agent that was stopped before it got its first prompt gets it again in the same chat", async ({
  paseo,
  workspaceId,
  stop,
  goOn,
  run,
}) => {
  paseo.promptTakes = new Promise(() => {});
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const unused = await paseo.waitForAgent("Refine");
  await expect.poll(() => run()?.stages[0]?.agents[0]?.created).toBe(true);
  await stop();
  await expect.poll(() => unused.hasLostItsPrompt).toBe(true);
  paseo.promptTakes = undefined;
  await goOn();
  await expect.poll(() => textsOf(unused)).toEqual([unused.created.prompt]);
  expect(run()?.stages[0]?.agents).toMatchObject([{ id: unused.id, state: "running" }]);
  await aWhile();
  expect(paseo.agents).toEqual([unused]);
});

// Claude keeps no prompt that is cancelled a moment after it got it.
test("an agent that was stopped before it said or did anything is started anew once its program has ended", async ({
  paseo,
  workspaceId,
  stop,
  goOn,
}) => {
  let begin = () => {};
  paseo.promptTakes = new Promise((resolve) => (begin = resolve));
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  refine.isSilent = true;
  begin();
  await expect.poll(() => refine.isInTurn).toBe(true);
  await stop();
  await expect.poll(() => refine.isInTurn).toBe(false);
  refine.close();
  await goOn();
  await expect.poll(() => paseo.agents).toHaveLength(2);
  const fresh = await paseo.waitForAgent("Refine");
  expect(fresh.id).not.toBe(refine.id);
  expect(fresh.created.prompt).toBe(refine.created.prompt);
  await expect.poll(() => refine.snapshot.archivedAt).not.toBeNull();
  expect(textsOf(refine)).toEqual([]);
});

// Only the agent that started it knows what it was to do.
test("an agent hears which child agents were stopped before they got their task", async ({
  paseo,
  refine,
  stop,
  goOn,
  states,
}) => {
  const child = await refine.createChild({ ...explore, title: "Look" });
  paseo.promptTakes = new Promise(() => {});
  refine.createChild(explore).catch(() => {});
  const unused = await paseo.waitForAgent("Explore");
  await expect.poll(states).toEqual(["running", "running", "running"]);
  await stop();
  await expect.poll(() => unused.hasLostItsPrompt).toBe(true);
  await goOn();
  const lost =
    "These of your agents were stopped before they got their task, and are gone: Explore. Start new ones for what is still to do.";
  await expect.poll(() => textsOf(refine)).toEqual([`${STOPPED}\n\n${lost}\n\n${agentsContinue(child)}`]);
  await expect.poll(() => unused.snapshot.archivedAt).not.toBeNull();
  expect(unused.messages).toEqual([]);
});

test("an agent that asked before the stop hears of its child agents at once, and once", async ({
  paseo,
  refine,
  stop,
  goOn,
  run,
}) => {
  const child = await refine.createChild(explore);
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  refine.endTurn();
  await stop();
  await goOn();
  await expect.poll(() => textsOf(child)).toEqual([STOPPED]);
  await expect.poll(() => textsOf(refine)).toEqual([whileItWaits(child)]);
  refine.startTurn();
  refine.endTurn();
  const target = { agentId: refine.id, roundId: run()?.stages[0]?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: [], text: "No" }] });
  const send = () => paseo.plugin.call(sendAnswersRpc, target);
  paseo.cannotSend = "The provider is switched off";
  expect((await send()).refused).not.toBeNull();
  paseo.cannotSend = undefined;
  expect(await send()).toEqual({ refused: null });
  expect(textsOf(refine).slice(1)).toEqual(["Answers to round 1 (1 of 1)\n\n**By mail?**\nNo"]);
});

test.for([
  { what: "report", tries: (refine: Agent) => refine.callTool("deliverer_report", { briefing }) },
  { what: "child agent", tries: (refine: Agent) => refine.createChild(explore).catch(() => {}) },
])("Continue tells an agent whose $what was refused in the stopped run", async ({ tries }, { refine, stop, goOn }) => {
  refine.endTurn();
  await expect.poll(() => refine.messages).toHaveLength(1);
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  await stop();
  await refine.hear("Take your recommendations and finish");
  await tries(refine);
  refine.endTurn();
  await aWhile();
  await goOn();
  await expect.poll(() => textsOf(refine).slice(1)).toEqual([STOPPED]);
});

test("a stage that had reported moves on although its workspace was archived in the middle of an answer", async ({
  paseo,
  workspaceId,
  refine,
  stop,
  goOn,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  await stop();
  await refine.hear("What did you publish?");
  const workspace = paseo.workspace(workspaceId);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await aWhile();
  paseo.restoreWorkspace(workspace);
  await goOn();
  // It owes the human that answer first.
  await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
  refine.startTurn();
  refine.endTurn();
  await paseo.waitForAgent("Spec");
});

// Paseo ends the page's call after 30 seconds.
test("Continue answers in time although a provider is still loading, and the run goes on after that", async ({
  paseo,
  refine,
  goOn,
  run,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  paseo.providersLate = "The providers are still loading";
  refine.endTurn();
  await expect.poll(() => run()?.stages[1]?.state).toBe("failed");
  paseo.providersLate = undefined;
  let load = () => {};
  paseo.providersTake = new Promise((resolve) => (load = resolve));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    const answered = goOn();
    await vi.advanceTimersByTimeAsync(26_000);
    await answered;
  } finally {
    vi.useRealTimers();
  }
  expect(run()?.stages[1]?.state).toBe("failed");
  load();
  await paseo.waitForAgent("Spec");
});

test("an agent hears of a child agent that was stopped before it did anything, and that one is gone", async ({
  paseo,
  refine,
  stop,
  goOn,
  states,
}) => {
  let begin = () => {};
  paseo.promptTakes = new Promise((resolve) => (begin = resolve));
  const creating = refine.createChild(explore);
  const child = await paseo.waitForAgent("Explore");
  child.isSilent = true;
  begin();
  await creating;
  // It waits for the human and doesn't go on by itself.
  await refine.hear("Wait for me");
  refine.endTurn();
  await stop();
  await goOn();
  await expect
    .poll(() => textsOf(refine))
    .toEqual([expect.stringContaining("stopped before they got their task, and are gone: Explore.")]);
  await expect.poll(() => child.snapshot.archivedAt).not.toBeNull();
  expect(child.messages).toEqual([]);
  await expect.poll(states).toEqual([expect.anything(), "failed"]);
});

test("an agent that had done nothing yet gets its prompt again with what the human wrote meanwhile", async ({
  paseo,
  workspaceId,
  stop,
  goOn,
}) => {
  paseo.promptTakes = new Promise(() => {});
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  await stop();
  refine.isSilent = true;
  await refine.hear("Only for members");
  await goOn();
  await expect.poll(() => textsOf(refine)).toHaveLength(1);
  const [prompt = ""] = textsOf(refine);
  expect(prompt.startsWith(refine.created.prompt ?? "-")).toBe(true);
  expect(prompt).toContain("Only for members");
  expect(paseo.agents).toEqual([refine]);
});

test("an agent that never got its first prompt gets it also after it has answered the human", async ({
  paseo,
  workspaceId,
  stop,
  goOn,
}) => {
  paseo.promptTakes = new Promise(() => {});
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  await stop();
  await refine.hear("Only for members");
  refine.endTurn();
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([refine.created.prompt]);
});

test("an agent that could not begin gets its first prompt once the human writes to it", async ({
  paseo,
  workspaceId,
  run,
}) => {
  paseo.promptTakes = new Promise(() => {});
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  refine.loseItsPrompt({ kind: "failed", error: { message: "Please log in" } });
  await expect.poll(() => run()?.stages[0]?.state).toBe("failed");
  await aWhile();
  await refine.hear("Fixed, go on");
  await expect.poll(() => textsOf(refine)).toEqual([refine.created.prompt]);
});

test("a child agent that was archived while the run was stopped stays archived", async ({ refine, stop, goOn }) => {
  const child = await refine.createChild(explore);
  await stop();
  child.archive();
  await goOn();
  await expect.poll(() => textsOf(refine)).toEqual([STOPPED]);
  await aWhile();
  expect(child.messages).toEqual([]);
  expect(child.snapshot.archivedAt).not.toBeNull();
});

test("what a message of Continue told that didn't arrive comes with the next one", async ({
  paseo,
  refine,
  stop,
  goOn,
  states,
}) => {
  const child = await refine.createChild(explore);
  await stop();
  refuseFor(paseo, refine);
  await goOn();
  await expect.poll(() => textsOf(child)).toEqual([STOPPED]);
  await expect.poll(states).toEqual(["failed", "running"]);
  vi.restoreAllMocks();
  child.startTurn();
  await goOn();
  await expect
    .poll(() => textsOf(refine))
    .toEqual([`${failedWith("The provider is switched off")}\n\n${agentsContinue(child)}`]);
});

test("an agent hears of a child agent that Continue could not reach", async ({ paseo, refine, stop, goOn }) => {
  const child = await refine.createChild(explore);
  await stop();
  refuseFor(paseo, child);
  await goOn();
  await expect.poll(() => textsOf(refine)).toHaveLength(2);
  expect(textsOf(refine).at(-1)).toContain("These of your agents were stopped and could not be continued: Explore.");
});

test("an agent with open questions hears of a stop only if there was one", async ({ paseo, refine, goOn, run }) => {
  const child = await refine.createChild(explore);
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  refine.endTurn();
  hitLimit(child);
  await aWhile();
  await goOn();
  await expect.poll(() => textsOf(child)).toHaveLength(1);
  const target = { agentId: refine.id, roundId: run()?.stages[0]?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: [], text: "No" }] });
  await paseo.plugin.call(sendAnswersRpc, target);
  expect(textsOf(refine).join()).toContain("By mail?");
  expect(textsOf(refine).join()).not.toContain("stopped this run");
});

// Continue would leave it alone with its question otherwise.
test("a report in a stopped run is refused for its open questions first", async ({ refine, stop }) => {
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  await stop();
  await refine.hear("Take your recommendations and finish");
  const refused = await refine.callTool("deliverer_report", { briefing });
  expect(refused).toMatchObject({ isError: true });
  expect(refused.text).toContain("questions");
  expect(refused.text).not.toContain("stopped");
});
