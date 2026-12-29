import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import {
  allRunsSubscription,
  continueRunRpc,
  type RunView,
  runSubscription,
  startRunRpc,
  stopRunRpc,
} from "../../shared/run";
import { system } from "./stand-in/accounts";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { expect, fake, settings, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const briefing = "https://github.com/slamdev/newsletter/issues/7";

// Time for what must not happen.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 50));

type StageView = RunView["stages"][number];

// The agent of a run's first stage in its first turn, and what the Run tab shows of a stage.
const test = base.extend<{ refine: Agent; stage: (name: string) => StageView | undefined }>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
  stage: async ({ paseo, workspaceId }, use) => {
    const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
    await use((name) => events.at(-1)?.run?.stages.find((shown) => shown.name === name));
  },
});

async function answerAll(paseo: Paseo, agent: Agent, stage: (name: string) => StageView | undefined): Promise<void> {
  const target = { agentId: agent.id, roundId: stage("Refine")?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: [], text: "By mail" }] });
  await paseo.plugin.call(sendAnswersRpc, target);
}

test("a stage is not started, then running, then finished", async ({ paseo, refine, stage }) => {
  await expect.poll(() => stage("Refine")).toMatchObject({ state: "running", agents: [{ state: "running" }] });
  expect(stage("Spec")).toEqual({ name: "Spec", state: "not started", agents: [] });

  await refine.callTool("deliverer_report", { briefing });
  expect(stage("Refine")?.state).toBe("running");
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  await expect.poll(() => stage("Spec")?.state).toBe("running");
  expect(stage("Refine")).toMatchObject({ state: "finished", agents: [{ state: "finished" }] });
});

const limit = "You've hit your limit · resets 3pm";

test("a failed turn fails the stage with the provider's message, until the human writes", async ({
  paseo,
  refine,
  stage,
}) => {
  refine.endTurn({ kind: "failed", error: { message: limit } });
  const failure = [{ title: "Its last turn failed", detail: limit, inSettings: false }];
  await expect.poll(() => stage("Refine")).toMatchObject({ state: "failed", agents: [{ state: "failed", failure }] });
  // Nothing retries by itself.
  await aWhile();
  expect(refine.messages).toEqual([]);
  expect(paseo.agents).toEqual([refine]);

  await refine.hear("continue");
  await expect.poll(() => stage("Refine")).toMatchObject({ state: "running", agents: [{ failure: [] }] });
});

test("an agent that was archived before it reported has failed, until the human unarchives it", async ({
  refine,
  stage,
}) => {
  await expect.poll(() => stage("Refine")?.state).toBe("running");
  refine.archive();
  const failure = [
    { title: "This agent was archived", detail: "Unarchive it in its chat, then write to it.", inSettings: false },
  ];
  await expect.poll(() => stage("Refine")).toMatchObject({ state: "failed", agents: [{ failure }] });

  refine.unarchive();
  await expect.poll(() => stage("Refine")?.state).toBe("waiting");
  await refine.hear("continue");
  await expect.poll(() => stage("Refine")?.state).toBe("running");
});

test("what Paseo says of an agent is known again after a reload", async ({ paseo, workspaceId, refine }) => {
  refine.archive();
  await paseo.reloadPlugin();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  expect(events[0]?.run?.stages[0]?.state).toBe("failed");
});

// A finished stage needs its agent no longer.
test("an agent that was archived after its report has finished", async ({ paseo, refine, stage }) => {
  await refine.callTool("deliverer_report", { briefing });
  refine.endTurn({ kind: "failed", error: { message: limit } });
  await paseo.waitForAgent("Spec");
  refine.archive();
  await aWhile();
  expect(stage("Refine")).toMatchObject({ state: "finished", agents: [{ failure: [] }] });
});

test("an agent that Paseo could not start has failed", async ({ paseo, workspaceId, stage }) => {
  paseo.cannotStart = "spawn fake-agent ENOENT";
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const failure = [{ title: "Its start failed", detail: "spawn fake-agent ENOENT", inSettings: false }];
  await expect.poll(() => stage("Refine")).toMatchObject({ state: "failed", agents: [{ created: false, failure }] });
});

const question = { title: "How it is sent", body: "By mail?", recommended: "By mail" };

test("an open question round waits for the human, until it is answered", async ({ paseo, refine, stage }) => {
  await refine.callTool("deliverer_ask", { questions: [question] });
  await expect.poll(() => stage("Refine")).toMatchObject({ state: "waiting", agents: [{ state: "waiting" }] });
  refine.endTurn();
  await aWhile();
  expect(stage("Refine")?.state).toBe("waiting");

  await answerAll(paseo, refine, stage);
  // Also before Paseo has started its next turn.
  await aWhile();
  expect(stage("Refine")?.state).toBe("running");
  expect(refine.messages).toHaveLength(1);
});

test("answers that do not reach a failed agent leave it failed", async ({ paseo, refine, stage }) => {
  await refine.callTool("deliverer_ask", { questions: [question] });
  refine.endTurn({ kind: "failed", error: { message: limit } });
  paseo.cannotSend = "The agent is gone";
  await answerAll(paseo, refine, stage);
  expect(stage("Refine")?.state).toBe("failed");
});

test("a permission prompt waits for the human, until it is answered", async ({ refine, stage }) => {
  await refine.askPermission({ kind: "tool", name: "Bash" });
  await expect.poll(() => stage("Refine")).toMatchObject({ state: "waiting", agents: [{ state: "waiting" }] });
  refine.allow();
  await expect.poll(() => stage("Refine")?.state).toBe("running");
});

test("an agent that the human stopped in its chat waits for them", async ({ refine, stage }) => {
  refine.endTurn({ kind: "canceled", reason: "Interrupted" });
  await expect.poll(() => stage("Refine")?.state).toBe("waiting");
  await aWhile();
  expect(refine.messages).toEqual([]);
});

const REMINDER =
  "Your turn ended without a question and without a report. If you need the user, ask with `deliverer_ask`. If this stage is finished, call `deliverer_report`. Otherwise carry on, or end your turn again if you are only waiting for a command that still runs.";

const heard = ({ messages }: Agent) => messages.map(({ text }) => text);

test("an agent that stops without a question or a report is reminded once, and then waits", async ({
  refine,
  stage,
}) => {
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
  await aWhile();
  expect(stage("Refine")?.state).toBe("running");

  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => stage("Refine")?.state).toBe("waiting");
  // News of a child agent, for example.
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  expect(heard(refine)).toEqual([REMINDER]);
  expect(stage("Refine")?.state).toBe("waiting");
});

test("an agent that only replied to the human waits without a reminder", async ({ refine, stage }) => {
  await refine.hear("What is the plan?");
  refine.endTurn();
  await expect.poll(() => stage("Refine")?.state).toBe("waiting");
  await aWhile();
  expect(refine.messages).toEqual([]);

  // Its next turn is not a reply.
  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

test("a message of the human allows one more reminder", async ({ refine }) => {
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
  refine.startTurn();
  refine.endTurn();
  await refine.hear("Go on");
  refine.endTurn();
  await aWhile();
  expect(heard(refine)).toEqual([REMINDER]);
  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER, REMINDER]);
});

test("answers allow one more reminder", async ({ paseo, refine, stage }) => {
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
  refine.startTurn();
  await refine.callTool("deliverer_ask", { questions: [question] });
  refine.endTurn();
  await answerAll(paseo, refine, stage);
  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER, expect.stringContaining("Answers to round 1"), REMINDER]);
});

// Paseo puts it into the turn that runs, which is still not a reply.
test("a message into a running turn does not make that turn a reply", async ({ refine }) => {
  await refine.hear("Use the old address", { into: "running turn" });
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

test("a reminder that does not reach the agent leaves it waiting", async ({ paseo, refine, stage }) => {
  paseo.cannotSend = "The agent is gone";
  refine.endTurn();
  await expect.poll(() => stage("Refine")?.state).toBe("waiting");
});

test("an agent whose child agents still work is running and gets no reminder", async ({ refine, stage }) => {
  refine.waitFor({ childAgents: 1, commands: 1 });
  refine.endTurn();
  await aWhile();
  expect(stage("Refine")?.state).toBe("running");
  expect(refine.messages).toEqual([]);

  // Such as after the human has archived the child, about which its parent may hear nothing.
  refine.waitFor({});
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

const explore = { title: "Explore", provider: "fake/large" };
const hitLimit = (agent: Agent) => agent.endTurn({ kind: "failed", error: { message: limit, code: "rate_limit" } });

// What the Run tab shows of a stage's only agent, and then of its child agents.
function statesIn(shown: StageView | undefined): (string | undefined)[] {
  const [agent] = shown?.agents ?? [];
  return [agent?.state, ...(agent?.children.map(({ state }) => state) ?? [])];
}

// Paseo counts none that has stopped, so it says that the parent waits for nothing.
test("a parent waits for its child agent at a usage limit, without a reminder", async ({ refine, stage }) => {
  const child = await refine.createChild(explore);
  hitLimit(child);
  // Paseo tells it of the failure.
  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => statesIn(stage("Refine"))).toEqual(["running", "failed"]);
  await aWhile();
  expect(stage("Refine")?.state).toBe("running");
  expect(refine.messages).toEqual([]);

  // Paseo counts it again a moment after its next turn has begun.
  await child.hear("Continue");
  await aWhile();
  expect(refine.messages).toEqual([]);

  // Nobody continues an archived one.
  hitLimit(child);
  child.archive();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

test("a parent whose child agent failed for another reason is reminded", async ({ refine }) => {
  const child = await refine.createChild(explore);
  child.endTurn({ kind: "failed", error: { message: "Overloaded", code: "server_error" } });
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

test("a child agent at a usage limit is told from one that failed, as long as the run needs it", async ({
  paseo,
  workspaceId,
  refine,
  stage,
}) => {
  hitLimit(await refine.createChild(explore));
  const other = await refine.createChild(explore);
  other.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  const marks = () => stage("Refine")?.agents[0]?.children.map((child) => [child.state, child.atUsageLimit]);
  await expect.poll(marks).toEqual([
    ["failed", true],
    ["failed", undefined],
  ]);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => marks()?.map(([, atUsageLimit]) => atUsageLimit)).toEqual([undefined, undefined]);
});

test("an agent that has finished still says that it needs a permission, and so does the badge", async ({
  paseo,
  refine,
  stage,
}) => {
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  const badge = () => events.at(-1)?.runs[0];
  await refine.callTool("deliverer_report", { briefing });
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  await expect.poll(() => stage("Spec")?.state).toBe("running");
  await refine.hear("Correct the briefing");
  await refine.askPermission({ kind: "tool", name: "Bash" });
  await expect.poll(() => stage("Refine")?.agents[0]).toMatchObject({ state: "finished", needsPermission: true });
  await expect.poll(badge).toMatchObject({ stage: "Spec", state: "waiting" });
  refine.allow();
  await expect.poll(() => stage("Refine")?.agents[0]?.needsPermission).toBeUndefined();
  await expect.poll(badge).toMatchObject({ stage: "Spec", state: "running" });
});

const comesFirst: [string, string, (agent: Agent) => unknown][] = [
  [
    "an open question round",
    "waiting",
    async (agent) => {
      await agent.callTool("deliverer_ask", { questions: [question] });
      agent.endTurn();
    },
  ],
  [
    "a permission prompt",
    "waiting",
    async (agent) => {
      agent.endTurn();
      await agent.askPermission({ kind: "tool", name: "Bash" });
    },
  ],
  ["a failure", "failed", (agent) => agent.endTurn({ kind: "failed", error: { message: "Overloaded" } })],
  ["a cancelled turn", "waiting", (agent) => agent.endTurn({ kind: "canceled", reason: "Interrupted" })],
];

for (const [what, state, happen] of comesFirst) {
  test(`${what} of a parent comes before its child agent at a usage limit`, async ({ refine, stage }) => {
    hitLimit(await refine.createChild(explore));
    await happen(refine);
    await expect.poll(() => statesIn(stage("Refine"))).toEqual([state, "failed"]);
    await aWhile();
    expect(stage("Refine")?.state).toBe(state);
  });
}

// A child agent has no question rounds. A cancelled one doesn't wait for the human, because its parent hears of it.
const childComesFirst = comesFirst
  .slice(1)
  .map(([what, state, happen]) => [what, what === "a cancelled turn" ? "stopped" : state, happen] as const);

for (const [what, state, happen] of childComesFirst) {
  test(`${what} of a child agent comes before its own one at a usage limit`, async ({ refine, stage }) => {
    const child = await refine.createChild(explore);
    hitLimit(await child.createChild({ ...explore, title: "Look" }));
    await happen(child);
    await expect.poll(() => statesIn(stage("Refine")).slice(1)).toEqual([state, "failed"]);
  });
}

// Refine doesn't wait for a child agent that has stopped by itself, whatever goes on below that one.
for (const [what, state, happen] of childComesFirst.slice(1)) {
  test(`${what} of a child agent comes before a chain that waits for a usage limit below it`, async ({
    refine,
    stage,
  }) => {
    const mid = await refine.createChild(explore);
    const low = await mid.createChild({ ...explore, title: "Look" });
    const bottom = await low.createChild({ ...explore, title: "Count" });
    hitLimit(bottom);
    low.endTurn();
    await happen(mid);
    refine.endTurn();
    await expect.poll(() => heard(refine)).toEqual([REMINDER]);
    expect(statesIn(stage("Refine")).slice(1)).toEqual([state, "running", "failed"]);
  });
}

test("an agent that waits for a background command is reminded once, and then runs", async ({ refine, stage }) => {
  refine.waitFor({ commands: 1 });
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  expect(stage("Refine")?.state).toBe("running");
  expect(heard(refine)).toEqual([REMINDER]);

  refine.waitFor({});
  await expect.poll(() => stage("Refine")?.state).toBe("waiting");
  expect(heard(refine)).toEqual([REMINDER]);
});

test("a reminder is still the only one after a reload", async ({ paseo, workspaceId, refine }) => {
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
  await paseo.reloadPlugin();
  refine.startTurn();
  refine.endTurn();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.stages[0]?.state).toBe("waiting");
  await aWhile();
  expect(heard(refine)).toEqual([REMINDER]);
});

// Refine never has two, but here only their states count. A stored run brings the second one.
test("a stage with several agents takes the state that needs the human most", async ({
  paseo,
  workspaceId,
  refine,
}) => {
  const config = { provider: "fake/large" };
  const { id } = await paseo.api.workspaces.ref(workspaceId).agents.create({ title: "Second", prompt: "Go", config });
  const second = await paseo.waitForAgent("Second");
  await paseo.stopPlugin();
  const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
  const run = JSON.parse(readFileSync(file, "utf8"));
  run.agents.push({ ...run.agents[0], id });
  writeFileSync(file, JSON.stringify(run));
  await paseo.startPlugin();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const becomes = (state: string, ...agents: string[]) =>
    expect
      .poll(() => events.at(-1)?.run?.stages[0])
      .toMatchObject({ state, agents: agents.map((one) => ({ state: one })) });

  await becomes("running", "running", "running");
  await second.askPermission({ kind: "tool", name: "Bash" });
  await becomes("waiting", "running", "waiting");
  refine.endTurn({ kind: "failed", error: { message: limit } });
  await becomes("failed", "failed", "waiting");
  second.allow();
  await becomes("failed", "failed", "running");
});

const fable = { provider: "fake", model: "fable", thinking: null, mode: "auto" };

// The settings can change while an earlier stage works, and a provider can withdraw a model.
test("a stage whose settings row no longer works fails with the reason, and starts no agent", async ({
  paseo,
  refine,
  stage,
}) => {
  paseo.settings = settings({ default: fake, spec: { ...fable, mode: "plan" } });
  await refine.callTool("deliverer_report", { briefing });
  refine.endTurn();
  const failure = [
    {
      title: "Spec: this model is no longer offered",
      detail: "The Spec row is set to “fable”. Choose another model.",
      inSettings: true,
    },
    {
      title: "Spec: this mode is no longer offered",
      detail: "The Spec row is set to “plan”. Choose another mode.",
      inSettings: true,
    },
  ];
  await expect
    .poll(() => stage("Spec"))
    .toMatchObject({ state: "failed", agents: [{ created: false, startedWith: briefing, failure }] });
  expect(paseo.agents).toEqual([refine]);
});

test("a stage without any settings row fails with the reason", async ({ paseo, refine, stage }) => {
  await refine.callTool("deliverer_report", { briefing });
  paseo.settings = {};
  refine.endTurn();
  await expect
    .poll(() => stage("Spec"))
    .toMatchObject({
      state: "failed",
      agents: [
        { created: false, startedWith: briefing, failure: [{ title: "The Default row is not set", inSettings: true }] },
      ],
    });
});

// The run would stand still otherwise, with nothing to see.
test("a stage whose settings row cannot be checked fails with the reason", async ({ paseo, refine, stage }) => {
  await refine.callTool("deliverer_report", { briefing });
  paseo.providersLate = "Timed out waiting for providers: codex";
  refine.endTurn();
  const failure = [
    {
      title: "The settings could not be checked",
      detail: "Timed out waiting for providers: codex",
      inSettings: false,
    },
  ];
  await expect.poll(() => stage("Spec")).toMatchObject({ state: "failed", agents: [{ failure }] });
});

test("a stage whose settings the plugin fails to read fails with the reason, until Continue", async ({
  paseo,
  workspaceId,
  refine,
  stage,
}) => {
  await refine.callTool("deliverer_report", { briefing });
  paseo.cannotReadSettings = "EMFILE: too many open files";
  refine.endTurn();
  await expect.poll(() => stage("Spec")?.state).toBe("failed");
  expect(stage("Spec")?.agents[0]?.failure).toMatchObject([
    { title: "The settings cannot be read", detail: expect.stringContaining("EMFILE: too many open files") },
  ]);
  paseo.cannotReadSettings = undefined;
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.waitForAgent("Spec");
});

// Right after a restart, a provider that no row uses can take that long.
test("a stage starts once every provider is ready, also after half a minute", async ({ paseo, refine, stage }) => {
  await refine.callTool("deliverer_report", { briefing });
  let load = () => {};
  paseo.providersTake = new Promise((resolve) => (load = resolve));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    refine.endTurn();
    await new Promise(setImmediate);
    await vi.advanceTimersByTimeAsync(40_000);
  } finally {
    vi.useRealTimers();
  }
  expect(stage("Spec")?.state).toBe("not started");
  load();
  await paseo.waitForAgent("Spec");
});

test("a broken row of a later stage does not fail this one", async ({ paseo, refine }) => {
  paseo.settings = settings({ default: fake, tickets: fable });
  await refine.callTool("deliverer_report", { briefing });
  refine.endTurn();
  expect((await paseo.waitForAgent("Spec")).model).toBe("large");
});

// Paseo counts them neither as agents nor as commands.
test("an agent that waits for subagents of its provider is running", async ({ refine, stage }) => {
  const child = await refine.createChild({ title: "Look", provider: "fake/large" });
  child.waitFor({ subagents: 1 });
  child.endTurn();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(stage("Refine")?.agents[0]?.children[0]?.state).toBe("running");
  child.waitFor({});
  // Paseo tells of its next turn at the latest.
  await child.hear("Anything else?");
  child.endTurn();
  await expect.poll(() => stage("Refine")?.agents[0]?.children[0]?.state).toBe("finished");
});

// The human can have stopped it, which Paseo doesn't tell apart.
test("the end of a turn that Claude began by itself brings no reminder", async ({ refine, stage }) => {
  await refine.hear("Wait for the build");
  refine.endTurn();
  refine.startTurn(system, { byItself: true });
  refine.endTurn();
  await aWhile();
  expect(heard(refine)).toEqual([]);
  expect(stage("Refine")?.state).toBe("waiting");
});
