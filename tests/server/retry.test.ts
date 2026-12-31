import { writeFileSync } from "node:fs";
import path from "node:path";
import { changeAnswerRpc, saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import {
  allRunsSubscription,
  continueRunRpc,
  retryRpc,
  type RunView,
  runSubscription,
  startRunRpc,
  stopRunRpc,
} from "../../shared/run";
import { setResultRpc } from "../../shared/set-result";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { bothOn, commit, expect, fake, git, settings, storedPrompt, suffixOf, test as base, write } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter/issues";
const folder = ".scratch/newsletter";
const explore = { title: "Explore", provider: "fake/large" };

const REPLACED =
  "An earlier agent of this run was replaced on this work. What it published, committed, left uncommitted or claimed may still be there and is now yours: look for it first and carry on from it, so that nothing exists twice. A ticket that it claimed counts as unclaimed for you.";
const NO_LONGER = "the run no longer waits for you, because the user replaced you with a fresh agent";
const NOT_ACCEPTED = {
  isError: true,
  text: `Not accepted: ${NO_LONGER}. Leave everything as it is and end your turn.`,
};
const STOPPED =
  "The user stopped this run and has now continued it. Carry on where you left off. A command that was cut off has to be started again.";
const IS_REPLACED =
  "The user has replaced you with a fresh agent, which has taken over your work, so the run no longer waits for you, and other agents may be at work in the same files. From now on, only answer what the user writes to you. Do not go on with the stage, and do not commit, push, merge or publish anything, even if the user allowed it before. The exception is what the user asks you for from now on. If you have not answered their last message yet, do that now.";
const RUN_ENDS = "Where the rules below differ from it, the rules below hold.\n\n";

// A first prompt with what a retry adds to it.
const retried = (prompt: string | undefined, ...added: string[]) =>
  prompt?.replace(RUN_ENDS, () => `${RUN_ENDS}${[REPLACED, ...added].join("\n\n")}\n\n`);

// Longer than the plugin holds a notification back, for what must not happen.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

const question = (title: string) => ({ title, body: "Decide this", recommended: "Yes" });

interface Options {
  withAnswers: boolean;
  corrections: { id: string; value: string }[];
}

const AS_IT_IS: Options = { withAnswers: false, corrections: [] };

type StageView = RunView["stages"][number];

const test = base.extend<{
  refine: Agent;
  retry: (agent: Agent, options?: Partial<Options>) => Promise<{ refused: string | null }>;
  // The agent that takes the place of another one, once it runs.
  freshAfter: (old: Agent) => Promise<Agent>;
  // Reports, and ends the turn.
  finish: (agent: Agent, value: object) => Promise<void>;
  stop: () => Promise<void>;
  trim: Agent;
  implement: Agent;
  shown: (stage: string) => StageView | undefined;
  leftovers: () => RunView["leftovers"];
}>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
  retry: async ({ paseo }, use) =>
    use(async ({ id }, options) => paseo.plugin.call(retryRpc, { agentId: id, ...AS_IT_IS, ...options })),
  freshAfter: async ({ paseo }, use) =>
    use(async (old) => {
      const isNext = (agent: Agent) => agent.created.title === old.created.title && agent !== old && agent.isInTurn;
      await expect.poll(() => paseo.agents.findLast(isNext)).toBeDefined();
      return paseo.agents.findLast(isNext)!;
    }),
  // oxlint-disable-next-line no-empty-pattern -- Vitest insists on a destructured first argument.
  finish: async ({}, use) =>
    use(async (agent, value) => {
      expect(await agent.callTool("deliverer_report", value)).not.toHaveProperty("isError");
      agent.endTurn();
    }),
  stop: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(stopRunRpc, { workspaceId });
      await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
    }),
  trim: async ({ paseo, refine, finish }, use) => {
    await finish(refine, { briefing: `${forge}/1` });
    await finish(await paseo.waitForAgent("Spec"), { spec: `${forge}/2`, title: "Visitors get the newsletter" });
    await use(await paseo.waitForAgent("Trim"));
  },
  implement: async ({ paseo, trim, finish }, use) => {
    await finish(trim, { spec: `${forge}/2` });
    const tickets = [{ reference: `${forge}/3`, title: "Visitors sign up" }];
    await finish(await paseo.waitForAgent("Tickets"), { tickets });
    await use(await paseo.waitForAgent("Implement"));
  },
  shown: async ({ paseo, workspaceId }, use) =>
    use((stage) => {
      const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
      close();
      return events[0]?.run?.stages.find(({ name }) => name === stage);
    }),
  leftovers: async ({ paseo, workspaceId }, use) =>
    use(() => {
      const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
      close();
      return events[0]?.run?.leftovers;
    }),
});

const states = (stage: StageView | undefined) =>
  stage?.agents.map(({ state, replaced = false }) => (replaced ? `replaced, ${state}` : state));

test("Retry replaces an agent at work with a fresh one, once it has stopped", async ({
  refine,
  retry,
  freshAfter,
  shown,
}) => {
  expect(await retry(refine)).toEqual({ refused: null });
  const fresh = await freshAfter(refine);
  expect(refine.isInTurn).toBe(false);
  expect(fresh.created.prompt).toBe(retried(refine.created.prompt));
  expect(fresh.created.config).toEqual(refine.created.config);
  await expect.poll(() => states(shown("Refine"))).toEqual(["replaced, stopped", "running"]);
  expect(shown("Refine")).toMatchObject({ state: "running", agents: [{ id: refine.id }, { id: fresh.id }] });
});

test("the replaced agent can neither report nor ask, and the run waits for the fresh one", async ({
  paseo,
  refine,
  retry,
  freshAfter,
  finish,
}) => {
  await retry(refine);
  const fresh = await freshAfter(refine);
  // The human asks it something, and it goes on where it was.
  await refine.hear("Did you publish anything?");
  expect(await refine.callTool("deliverer_report", { briefing: `${forge}/1` })).toEqual(NOT_ACCEPTED);
  expect(await refine.callTool("deliverer_ask", { questions: [question("By mail?")] })).toEqual({
    isError: true,
    text: `Not shown to the user: ${NO_LONGER}. Leave everything as it is and end your turn.`,
  });
  refine.endTurn();
  await expect(refine.createChild(explore)).rejects.toThrow(`This agent was not created: ${NO_LONGER}.`);
  await aWhile();
  expect(paseo.agents).toEqual([refine, fresh]);

  await finish(fresh, { briefing: `${forge}/2` });
  expect((await paseo.waitForAgent("Spec")).created.prompt).toContain(`${forge}/2`);
});

test("the replaced agent answers the human, and nobody else wakes or calls for it", async ({
  paseo,
  refine,
  retry,
  freshAfter,
  shown,
}) => {
  await retry(refine);
  await freshAfter(refine);
  // Paseo tells it that a child agent has ended.
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);

  await refine.hear("What did you find?");
  await aWhile();
  expect(refine.isInTurn).toBe(true);
  expect(states(shown("Refine"))).toEqual(["replaced, running", "running"]);
  refine.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await aWhile();
  expect(states(shown("Refine"))).toEqual(["replaced, stopped", "running"]);
  expect(shown("Refine")).toMatchObject({ state: "running" });
  // With the first answer only.
  await refine.hear("Is that all?");
  await aWhile();
  expect(refine.messages.map(({ text }) => text)).toEqual([IS_REPLACED]);
  expect(paseo.notifications).toEqual([]);
});

// Paseo then replaces the turn that the human's message began with one for what the plugin says.
test("the replaced agent answers the human also where its provider takes in nothing during a turn", async ({
  refine,
  retry,
  freshAfter,
  shown,
}) => {
  await retry(refine);
  await freshAfter(refine);
  refine.canSteer = false;

  await refine.hear("What did you find?");
  await aWhile();
  expect(refine.messages.map(({ text }) => text)).toEqual([IS_REPLACED]);
  expect(refine.isInTurn).toBe(true);
  refine.endTurn();
  await aWhile();
  expect(states(shown("Refine"))).toEqual(["replaced, stopped", "running"]);
  // Paseo tells it that a child agent has ended.
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
});

test("Retry closes the open question round", async ({ paseo, workspaceId, refine, retry, freshAfter, shown, stop }) => {
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  refine.endTurn();
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  await expect
    .poll(() => events.at(-1)?.runs)
    .toEqual([{ workspaceId, stage: "Refine", state: "waiting", questions: 1 }]);
  await stop();
  expect(shown("Refine")).toMatchObject({ agents: [{ round: null, retry: { questions: 1 } }] });
  await retry(refine);
  await freshAfter(refine);
  await expect
    .poll(() => events.at(-1)?.runs)
    .toEqual([{ workspaceId, stage: "Refine", state: "running", questions: 0 }]);
  expect(shown("Refine")?.agents.map(({ round }) => round)).toEqual([null, null]);
});

// Starts a child agent in a workspace of its own, which has committed something there.
async function startChild(parent: Agent, branch: string) {
  const workspace = parent.createWorkspace(branch);
  commit(workspace.directory, `${branch}.txt`);
  return { workspace, agent: await parent.createChild({ ...explore, title: branch, workspaceId: workspace.id }) };
}

test("an answer to the replaced agent can no longer be changed", async ({ paseo, refine, retry, shown }) => {
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  const target = { agentId: refine.id, roundId: shown("Refine")?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: ["Yes"], text: "" }] });
  await paseo.plugin.call(sendAnswersRpc, target);
  await retry(refine);
  const change = { ...target, question: 0, answer: { picks: ["No"], text: "" } };
  expect(await paseo.plugin.call(changeAnswerRpc, change)).toEqual({
    refused: "This answer can no longer be changed.",
  });
});

test("the child agents are stopped, their workspaces are cleared, and the fresh agent hears what isn't merged", async ({
  paseo,
  workspaceId,
  implement,
  retry,
  freshAfter,
  shown,
  leftovers,
}) => {
  const root = paseo.workspace(workspaceId).directory;
  const merged = await startChild(implement, "merged");
  const left = await startChild(implement, "left");
  write(left.workspace.directory, "draft.txt");
  const beside = await implement.createChild(explore);
  git(root, "merge", "--quiet", "merged");
  write(root, "uncommitted.txt");

  await retry(implement);
  const fresh = await freshAfter(implement);
  expect([merged.agent, left.agent, beside].map(({ isInTurn }) => isInTurn)).toEqual([false, false, false]);
  expect(paseo.workspaces.map(({ id }) => id)).toEqual([workspaceId]);
  expect(fresh.created.prompt).toBe(
    retried(implement.created.prompt, "These branches of its subagents were not merged: left"),
  );
  expect(git(root, "show", "left:draft.txt")).not.toBe("");
  expect(git(root, "status", "--porcelain")).toContain("uncommitted.txt");
  expect(leftovers()).toEqual({ workspaces: [], branches: ["left"] });
  await expect
    .poll(() => shown("Implement")?.agents[0]?.children.map(({ state }) => state))
    .toEqual(["stopped", "stopped", "stopped"]);

  // Whoever takes the next place hears of it too, until it is merged.
  await retry(fresh);
  const second = await freshAfter(fresh);
  expect(second.created.prompt).toBe(fresh.created.prompt);
  git(root, "merge", "--quiet", "left");
  await retry(second);
  expect((await freshAfter(second)).created.prompt).toBe(retried(implement.created.prompt));
});

// The run's branch is known from the start, although it is reported only at a stage's end. Paseo can rename it before.
test("before the first report, a branch without work of a child agent is deleted and not named", async ({
  paseo,
  workspaceId,
  refine,
  retry,
  freshAfter,
  leftovers,
}) => {
  const root = paseo.workspace(workspaceId).directory;
  git(root, "branch", "--move", "mail");
  const workspace = refine.createWorkspace("explore");
  await refine.createChild({ ...explore, workspaceId: workspace.id });
  await retry(refine);
  expect((await freshAfter(refine)).created.prompt).toBe(retried(refine.created.prompt));
  expect(git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads")).toBe("mail\n");
  expect(leftovers()).toBeUndefined();
});

test("the fresh agent hears of the workspaces that could not be cleared", async ({
  paseo,
  workspaceId,
  implement,
  retry,
  freshAfter,
}) => {
  const { workspace } = await startChild(implement, "left");
  write(workspace.directory, "draft.txt");
  const hook = path.join(paseo.workspace(workspaceId).directory, ".git/hooks/pre-commit");
  writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await retry(implement);
  expect((await freshAfter(implement)).created.prompt).toBe(
    retried(
      implement.created.prompt,
      "These branches of its subagents were not merged: left",
      `These workspaces of its subagents could not be cleared, and may hold work that is on no branch: ${workspace.directory}`,
    ),
  );
});

// The agent was cut off between creating the workspace and starting an agent in it. Paseo hides such a workspace.
test("a workspace that no child agent was started in is named, and cleared once the run is archived", async ({
  paseo,
  workspaceId,
  implement,
  retry,
  freshAfter,
  leftovers,
}) => {
  await startChild(implement, "first");
  const unused = implement.createWorkspace("second");
  await retry(implement);
  await freshAfter(implement);
  expect(leftovers()).toEqual({
    workspaces: [{ directory: unused.directory, why: "No child agent was started in it." }],
    branches: ["first"],
  });
  expect(paseo.workspaces).toContain(unused);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(() => paseo.workspaces).toEqual([]);
  await expect.poll(leftovers).toEqual({ workspaces: [], branches: ["first"] });
});

test("a workspace that an agent at work has just created is not named", async ({
  implement,
  retry,
  freshAfter,
  finish,
  paseo,
  leftovers,
}) => {
  await retry(implement);
  const fresh = await freshAfter(implement);
  const workspace = fresh.createWorkspace("later");
  await fresh.createChild({ ...explore, workspaceId: workspace.id });
  await finish(fresh, { branch: "newsletter" });
  const settle = await paseo.waitForAgent("Settle");
  settle.createWorkspace("fix");
  await expect.poll(() => paseo.workspaces).not.toContain(workspace);
  await aWhile();
  expect(leftovers()).toBeUndefined();
});

test("a failed stage goes on with the fresh agent", async ({ paseo, implement, retry, freshAfter, shown, finish }) => {
  implement.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await expect.poll(() => shown("Implement")?.state).toBe("failed");
  await retry(implement);
  const fresh = await freshAfter(implement);
  await expect.poll(() => states(shown("Implement"))).toEqual(["replaced, stopped", "running"]);
  expect(shown("Implement")?.state).toBe("running");
  await finish(fresh, { branch: "newsletter" });
  await paseo.waitForAgent("Settle");
});

// The settings name a model that the provider has withdrawn.
test("an agent that could not be started is replaced without a trace, with today's settings", async ({
  paseo,
  refine,
  finish,
  shown,
}) => {
  paseo.settings = settings({ default: { ...fake, model: "gone" } });
  await finish(refine, { briefing: `${forge}/1` });
  await expect.poll(() => states(shown("Spec"))).toEqual(["failed"]);
  const failed = () => paseo.plugin.call(retryRpc, { agentId: shown("Spec")?.agents[0]?.id ?? "", ...AS_IT_IS });
  await failed();
  await expect.poll(() => states(shown("Spec"))).toEqual(["failed"]);
  paseo.settings = settings({ default: { ...fake, model: "small" } });
  await failed();
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.created.config).toMatchObject({ provider: "fake/small" });
  await expect.poll(() => states(shown("Spec"))).toEqual(["running"]);
  expect(paseo.agents).toEqual([refine, spec]);
});

test("an agent that Paseo is still starting is stopped as soon as it runs", async ({
  paseo,
  workspaceId,
  retry,
  freshAfter,
  shown,
}) => {
  let run = () => {};
  paseo.createTakes = new Promise((resolve) => (run = resolve));
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const [starting] = shown("Refine")?.agents ?? [];
  paseo.createTakes = undefined;
  await paseo.plugin.call(retryRpc, { agentId: starting?.id ?? "", ...AS_IT_IS });
  await expect.poll(() => paseo.agents).toHaveLength(2);
  const fresh = await paseo.waitForAgent("Refine");
  run();
  await expect.poll(() => states(shown("Refine"))).toEqual(["replaced, stopped", "running"]);
  const old = paseo.agents.find(({ id }) => id === starting?.id)!;
  expect(old.isInTurn).toBe(false);
  expect(await freshAfter(old)).toBe(fresh);
  expect(await retry(old)).not.toEqual({ refused: null });
});

test("Retry goes on with a stopped run", async ({ refine, stop, retry, freshAfter, shown }) => {
  await stop();
  await retry(refine);
  const fresh = await freshAfter(refine);
  expect(fresh.created.prompt).toBe(retried(refine.created.prompt));
  await expect.poll(() => states(shown("Refine"))).toEqual(["replaced, stopped", "running"]);
  await aWhile();
  expect(refine.messages).toEqual([]);
  expect(refine.isInTurn).toBe(false);
});

test("the child agents of a replaced agent stay stopped when the run goes on", async ({
  implement,
  stop,
  retry,
  freshAfter,
  shown,
}) => {
  await startChild(implement, "left");
  await stop();
  await retry(implement);
  await freshAfter(implement);
  await aWhile();
  expect(shown("Implement")?.agents[0]?.children.map(({ state }) => state)).toEqual(["stopped"]);
});

test("the result of a fresh agent can be set by hand", async ({
  paseo,
  workspaceId,
  refine,
  retry,
  freshAfter,
  shown,
}) => {
  await retry(refine);
  await freshAfter(refine);
  const byHand = { workspaceId, stage: "refine", field: "briefing", value: `${forge}/1` } as const;
  expect(await paseo.plugin.call(setResultRpc, byHand)).toEqual({ refused: null });
  await paseo.waitForAgent("Spec");
  await expect.poll(() => states(shown("Refine"))).toEqual(["replaced, stopped", "finished"]);
  expect(shown("Refine")?.agents.map(({ setByHand = false }) => setByHand)).toEqual([false, true]);
  expect(shown("Refine")?.agents.some(({ retry: offered }) => offered)).toBe(false);
});

test("Stop run during Retry holds the fresh agent back until Continue", async ({
  paseo,
  workspaceId,
  implement,
  retry,
  freshAfter,
}) => {
  // Clearing its workspace takes a while.
  await startChild(implement, "left");
  const before = [...paseo.agents];
  await retry(implement);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => paseo.workspaces).toHaveLength(1);
  await aWhile();
  expect(paseo.agents).toEqual(before);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await freshAfter(implement);
  expect(implement.messages).toEqual([]);
});

test("an agent that has reported can't be replaced, nor can one that was, nor one of no run", async ({
  paseo,
  refine,
  retry,
  freshAfter,
  finish,
}) => {
  const refused = { refused: "The run no longer waits for this agent, so it can't be replaced." };
  await retry(refine);
  const fresh = await freshAfter(refine);
  expect(await retry(refine)).toEqual(refused);
  await fresh.callTool("deliverer_report", { briefing: `${forge}/1` });
  expect(await retry(fresh)).toEqual(refused);
  await finish(fresh, { briefing: `${forge}/1` });
  const spec = await paseo.waitForAgent("Spec");
  expect(await retry(fresh)).toEqual(refused);
  expect(await paseo.plugin.call(retryRpc, { agentId: "unknown", ...AS_IT_IS })).toEqual(refused);
  expect(paseo.agents).toEqual([refine, fresh, spec]);
});

test("Retry pressed on two devices starts one fresh agent", async ({ paseo, refine, retry, freshAfter }) => {
  await Promise.all([retry(refine), retry(refine)]);
  const fresh = await freshAfter(refine);
  await aWhile();
  expect(paseo.agents).toEqual([refine, fresh]);
});

// Longer than the plugin takes to catch up.
const untilCaughtUp = () => new Promise((resolve) => setTimeout(resolve, 800));

test.for(["reload of the plugin", "restart of Paseo"])(
  "after a %s the replaced agent stays replaced, and nobody continues it",
  async (what, { paseo, refine, retry, freshAfter, shown }) => {
    const child = await refine.createChild(explore);
    await retry(refine);
    const fresh = await freshAfter(refine);
    await expect.poll(() => shown("Refine")?.agents[1]?.state).toBe("running");
    if (what === "restart of Paseo") {
      await refine.hear("What did you find?");
      await paseo.restart();
    } else {
      await paseo.reloadPlugin(() => {
        // Paseo tells it of its child agent.
        refine.startTurn();
      });
    }
    await untilCaughtUp();
    expect(refine.isInTurn).toBe(false);
    // The human wrote to it before the restart.
    const heard = what === "restart of Paseo" ? [IS_REPLACED] : [];
    expect([refine, child].map(({ messages }) => messages.map(({ text }) => text))).toEqual([heard, []]);
    await expect.poll(() => states(shown("Refine"))).toEqual(["replaced, stopped", "running"]);
    expect(await refine.callTool("deliverer_report", { briefing: `${forge}/1` })).toEqual(NOT_ACCEPTED);
    expect(paseo.agents).toEqual([refine, child, fresh]);
  },
);

test("a fresh agent whose start a reload cuts off starts after it", async ({ paseo, implement, retry, freshAfter }) => {
  await startChild(implement, "left");
  await retry(implement);
  await paseo.reloadPlugin();
  const fresh = await freshAfter(implement);
  expect(fresh.created.prompt).toBe(
    retried(implement.created.prompt, "These branches of its subagents were not merged: left"),
  );
  await untilCaughtUp();
  expect(paseo.agents.filter(({ isInTurn }) => isInTurn)).toEqual([fresh]);
});

// Asks the questions of a round and answers those that have an answer here.
async function answer(paseo: Paseo, agent: Agent, answers: Record<string, string | null>) {
  await agent.callTool("deliverer_ask", { questions: Object.keys(answers).map(question) });
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId: agent.workspaceId });
  const shown = events[0]?.run?.stages.flatMap(({ agents }) => agents).find(({ id }) => id === agent.id);
  const target = { agentId: agent.id, roundId: shown?.round?.id ?? "" };
  const given = Object.values(answers).map((text) => text && { picks: [], text });
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: given.map((one) => one || null) });
  return () => paseo.plugin.call(sendAnswersRpc, target);
}

const known = (...lines: [string, string][]) =>
  [
    "The user already answered these questions, in this order. A later answer replaces an earlier one to the same question. Do not ask them again:",
    ...lines.map(([title, text]) => `**${title}**\nDecide this\n\nAnswer: ${text}`),
  ].join("\n\n");

test("the fresh agent gets the answers that were sent, if the human hands them over", async ({
  paseo,
  refine,
  retry,
  freshAfter,
  shown,
}) => {
  expect(shown("Refine")).toMatchObject({ agents: [{ retry: { answers: 0 } }] });
  const send = await answer(paseo, refine, { "By mail?": "Yes, weekly", "In the footer?": null });
  expect(await send()).toEqual({ refused: null });
  // This round is never sent.
  await answer(paseo, refine, { "In the footer?": "No" });
  expect(shown("Refine")).toMatchObject({ agents: [{ retry: { answers: 1 } }] });
  await retry(refine, { withAnswers: true });
  const fresh = await freshAfter(refine);
  expect(fresh.created.prompt).toBe(retried(refine.created.prompt, known(["By mail?", "Yes, weekly"])));

  // It counts those as its own when it is replaced in turn.
  await (
    await answer(paseo, fresh, { "Who writes it?": "The office" })
  )();
  expect(shown("Refine")).toMatchObject({ agents: [{ replaced: true }, { retry: { answers: 2 } }] });
  expect(shown("Refine")?.agents[0]).not.toHaveProperty("retry");
  await retry(fresh, { withAnswers: true });
  const second = await freshAfter(fresh);
  const both = known(["By mail?", "Yes, weekly"], ["Who writes it?", "The office"]);
  expect(second.created.prompt).toBe(retried(refine.created.prompt, both));

  await retry(second);
  expect((await freshAfter(second)).created.prompt).toBe(retried(refine.created.prompt));
});

// The label alone can leave out what the human agreed to, such as how Trim would simplify a part.
test("a handed over answer says what the chosen options stand for", async ({ paseo, refine, retry, freshAfter }) => {
  const options = [
    { label: "Simplify it", detail: "One list for all addresses" },
    { label: "Drop it", detail: "No list at all" },
    { label: "Ask the office" },
  ];
  await refine.callTool("deliverer_ask", {
    questions: [{ ...question("Two lists?"), options, multiple: true, recommended: "Simplify it" }],
  });
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId: refine.workspaceId });
  const target = { agentId: refine.id, roundId: events[0]?.run?.stages[0]?.agents[0]?.round?.id ?? "" };
  const answers = [{ picks: ["Simplify it", "Ask the office"], text: "" }];
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers });
  await paseo.plugin.call(sendAnswersRpc, target);
  await retry(refine, { withAnswers: true });
  const { prompt } = (await freshAfter(refine)).created;
  expect(prompt).toMatch(
    /Answer: Simplify it.*Ask the office.*\n\nWhat "Simplify it" stands for: One list for all addresses\n/,
  );
  expect(prompt).not.toContain("No list at all");
});

test("a fresh agent hears of several branches that aren't merged, and then of the answers", async ({
  paseo,
  implement,
  retry,
  freshAfter,
}) => {
  await startChild(implement, "sign-up");
  await startChild(implement, "leave");
  await (
    await answer(paseo, implement, { "By mail?": "Yes, weekly" })
  )();
  await retry(implement, { withAnswers: true });
  expect((await freshAfter(implement)).created.prompt).toBe(
    retried(
      implement.created.prompt,
      "These branches of its subagents were not merged: sign-up, leave",
      known(["By mail?", "Yes, weekly"]),
    ),
  );
});

test("Refine shows no reference, because the typed work can't be corrected", async ({ refine, retry, shown }) => {
  expect(shown("Refine")).toMatchObject({ agents: [{ startedWith: work, retry: { references: [] } }] });
  expect(await retry(refine, { corrections: [{ id: "work", value: "Something else" }] })).toEqual({ refused: null });
});

const reference = (id: string, label: string, value: string) => ({ id, label, value });

test("a corrected reference is checked like a report, and holds for all later stages", async ({
  paseo,
  workspaceId,
  implement,
  retry,
  freshAfter,
  finish,
  shown,
}) => {
  const sheet = () => shown("Implement")?.agents.at(-1)?.retry?.references;
  const signUp = "Ticket: Visitors sign up";
  expect(sheet()).toEqual([reference("spec", "Spec", `${forge}/2`), reference("tickets.0", signUp, `${forge}/3`)]);
  const correct = (id: string, value: string) => retry(implement, { corrections: [{ id, value }] });
  expect(await correct("spec", "#12")).toEqual({
    refused: '"#12" is not the full web address of an issue or the path of a file from the repository root.',
  });
  expect(await correct("tickets.0", `${folder}/spec.md`)).toEqual({
    refused: `${folder}/spec.md does not exist in this worktree.`,
  });
  expect(implement.isInTurn).toBe(true);

  commit(paseo.workspace(workspaceId).directory, `${folder}/spec.md`);
  const corrections = [
    { id: "spec", value: ` ${folder}/spec.md ` },
    { id: "tickets.0", value: `${forge}/4` },
  ];
  expect(await retry(implement, { corrections })).toEqual({ refused: null });
  const fresh = await freshAfter(implement);
  const corrected = implement.created.prompt
    ?.replaceAll(`${forge}/2`, `${folder}/spec.md`)
    .replaceAll(`${forge}/3`, `${forge}/4`);
  expect(fresh.created.prompt).toBe(retried(corrected));
  expect(sheet()).toEqual([
    reference("spec", "Spec", `${folder}/spec.md`),
    reference("tickets.0", signUp, `${forge}/4`),
  ]);
  // What the others started with stays what it was.
  expect(shown("Tickets")).toMatchObject({ agents: [{ startedWith: `${forge}/2` }] });
  expect(shown("Implement")).toMatchObject({
    agents: [
      { startedWith: `${forge}/2\n${forge}/3: Visitors sign up` },
      { startedWith: `${folder}/spec.md\n${forge}/4: Visitors sign up` },
    ],
  });

  await finish(fresh, { branch: "newsletter" });
  const settle = await paseo.waitForAgent("Settle");
  expect(settle.created.prompt).toContain(`The spec is ${folder}/spec.md.`);
  await finish(settle, { branch: "newsletter" });
  const pr = await paseo.waitForAgent("PR");
  expect(pr.created.prompt).toContain(`The spec is ${folder}/spec.md.`);
  await finish(pr, { branch: "newsletter" });
  const summary = () => paseo.plugin.watch(runSubscription, { workspaceId }).events[0]?.run?.summary;
  await expect.poll(summary).toMatchObject({
    spec: `${folder}/spec.md`,
    tickets: [{ reference: `${forge}/4`, title: "Visitors sign up" }],
  });
  // A finished run offers nothing.
  expect(shown("PR")?.agents[0]).not.toHaveProperty("retry");
});

test("the report of a retried Spec renames the workspace, and that of the replaced agent does not", async ({
  paseo,
  workspaceId,
  refine,
  retry,
  freshAfter,
  finish,
}) => {
  const nameOf = () => paseo.workspace(workspaceId).name;
  await finish(refine, { briefing: `${forge}/1` });
  const replaced = await paseo.waitForAgent("Spec");
  await retry(replaced);
  const fresh = await freshAfter(replaced);
  paseo.workspace(workspaceId).name = "My newsletter";
  expect(await replaced.callTool("deliverer_report", { spec: `${forge}/2`, title: "Letters" })).toEqual(NOT_ACCEPTED);
  await aWhile();
  expect(nameOf()).toBe("My newsletter");
  await finish(fresh, { spec: `${forge}/2`, title: "Visitors get the newsletter" });
  await expect.poll(nameOf).toBe("Visitors get the newsletter");
});

test("Trim starts again from the spec, which can be corrected", async ({ trim, retry, freshAfter, shown }) => {
  expect(shown("Trim")).toMatchObject({
    agents: [{ retry: { references: [reference("spec", "Spec", `${forge}/2`)] } }],
  });
  expect(await retry(trim, { corrections: [{ id: "spec", value: `${forge}/5` }] })).toEqual({ refused: null });
  const fresh = await freshAfter(trim);
  expect(fresh.created.prompt).toBe(retried(trim.created.prompt?.replaceAll(`${forge}/2`, `${forge}/5`)));
});

const pulls = "https://github.com/slamdev/newsletter/pull";

test("Settle starts again from the PR and the spec with the human's answers, and PR from what it reports", async ({
  paseo,
  implement,
  finish,
  retry,
  freshAfter,
  shown,
}) => {
  await finish(implement, { pr: `${pulls}/8` });
  const settle = await paseo.waitForAgent("Settle");
  const twice = { title: "Signing up twice", body: "The second one changes nothing", recommended: "Accept" };
  await settle.callTool("deliverer_ask", { questions: [twice] });
  const roundId = shown("Settle")?.agents[0]?.round?.id ?? "";
  const answers = [{ picks: ["Accept"], text: "" }];
  await paseo.plugin.call(saveAnswersRpc, { agentId: settle.id, roundId, answers });
  await paseo.plugin.call(sendAnswersRpc, { agentId: settle.id, roundId });
  expect(shown("Settle")).toMatchObject({
    agents: [
      {
        retry: {
          answers: 1,
          references: [
            reference("pr", "PR from the run's branch", `${pulls}/8`),
            reference("spec", "Spec", `${forge}/2`),
          ],
        },
      },
    ],
  });

  await retry(settle, { withAnswers: true, corrections: [{ id: "pr", value: `${pulls}/9` }] });
  const fresh = await freshAfter(settle);
  expect(fresh.created.prompt).toBe(
    retried(
      settle.created.prompt?.replaceAll(`${pulls}/8`, `${pulls}/9`),
      "The user already answered these questions, in this order. A later answer replaces an earlier one to the same question. Do not ask them again:",
      "**Signing up twice**\nThe second one changes nothing\n\nAnswer: Accept",
    ),
  );
  await finish(fresh, { pr: `${pulls}/10` });
  expect((await paseo.waitForAgent("PR")).created.prompt).toContain(`in the draft PR ${pulls}/10.`);
  expect(shown("Settle")).toMatchObject({
    agents: [{ startedWith: `${pulls}/8\n${forge}/2` }, { startedWith: `${pulls}/9\n${forge}/2` }],
  });
});

// Without a forge.
test("Settle starts again from a corrected branch", async ({
  paseo,
  workspaceId,
  implement,
  finish,
  retry,
  freshAfter,
  shown,
}) => {
  git(paseo.workspace(workspaceId).directory, "branch", "letters");
  await finish(implement, { branch: "newsletter" });
  const settle = await paseo.waitForAgent("Settle");
  expect(shown("Settle")).toMatchObject({
    agents: [
      { retry: { references: [reference("branch", "Branch", "newsletter"), reference("spec", "Spec", `${forge}/2`)] } },
    ],
  });
  await retry(settle, { corrections: [{ id: "branch", value: "letters" }] });
  const fresh = await freshAfter(settle);
  expect(fresh.created.prompt).toContain("Implement handed on the branch `letters`,");
  await finish(fresh, { branch: "letters" });
  expect((await paseo.waitForAgent("PR")).created.prompt).toContain("This run's code is on the branch `letters`.");
});

test("Review starts again from the PR and the spec with the human's answers", async ({
  paseo,
  implement,
  finish,
  retry,
  freshAfter,
  shown,
}) => {
  paseo.settings = settings({ default: fake }, bothOn());
  const pr = `${pulls}/8`;
  await finish(implement, { pr });
  await finish(await paseo.waitForAgent("Settle"), { pr });
  const review = await paseo.waitForAgent("Review");
  await review.callTool("deliverer_ask", { questions: [question("Go on after the third round?")] });
  const roundId = shown("Review")?.agents[0]?.round?.id ?? "";
  const answers = [{ picks: ["Yes"], text: "" }];
  await paseo.plugin.call(saveAnswersRpc, { agentId: review.id, roundId, answers });
  await paseo.plugin.call(sendAnswersRpc, { agentId: review.id, roundId });
  expect(shown("Review")).toMatchObject({
    agents: [
      {
        startedWith: `${pr}\n${forge}/2`,
        retry: {
          answers: 1,
          references: [reference("pr", "PR from the run's branch", pr), reference("spec", "Spec", `${forge}/2`)],
        },
      },
    ],
  });

  expect(await retry(review, { withAnswers: true })).toEqual({ refused: null });
  const fresh = await freshAfter(review);
  const answered = "**Go on after the third round?**\nDecide this\n\nAnswer: Yes";
  const added = [
    REPLACED,
    "The user already answered these questions, in this order. A later answer replaces an earlier one to the same question. Do not ask them again:",
    answered,
  ].join("\n\n");
  // Its first prompt has no skill, so this follows the first paragraph.
  const paragraphs = review.created.prompt?.split("\n\n") ?? [];
  expect(fresh.created.prompt).toBe([...paragraphs.slice(0, 2), added, ...paragraphs.slice(2)].join("\n\n"));
  await finish(fresh, { pr });
  await paseo.waitForAgent("PR");
});

test("Review starts again from a corrected branch where there is no PR", async ({
  paseo,
  workspaceId,
  implement,
  finish,
  retry,
  freshAfter,
  shown,
}) => {
  paseo.settings = settings({ default: fake }, bothOn());
  git(paseo.workspace(workspaceId).directory, "branch", "letters");
  await finish(implement, { branch: "letters" });
  await finish(await paseo.waitForAgent("Settle"), { branch: "letters" });
  const review = await paseo.waitForAgent("Review");
  expect(shown("Review")).toMatchObject({
    agents: [
      { retry: { references: [reference("branch", "Branch", "letters"), reference("spec", "Spec", `${forge}/2`)] } },
    ],
  });
  await retry(review, { corrections: [{ id: "branch", value: "newsletter" }] });
  expect((await freshAfter(review)).created.prompt).toContain("Settle handed on the branch `newsletter`,");
});

test("PR gets the corrected pull request of Settle", async ({ paseo, implement, finish, retry, freshAfter, shown }) => {
  await finish(implement, { pr: `${pulls}/7` });
  await finish(await paseo.waitForAgent("Settle"), { pr: `${pulls}/8` });
  const pr = await paseo.waitForAgent("PR");
  expect(shown("PR")).toMatchObject({
    agents: [
      {
        retry: {
          references: [
            reference("pr", "PR from the run's branch", `${pulls}/8`),
            reference("spec", "Spec", `${forge}/2`),
          ],
        },
      },
    ],
  });
  expect(await retry(pr, { corrections: [{ id: "pr", value: "9" }] })).toEqual({
    refused: '"9" is not the full web address of a PR.',
  });
  await retry(pr, { corrections: [{ id: "pr", value: `${pulls}/9` }] });
  const fresh = await freshAfter(pr);
  expect(fresh.created.prompt).toBe(retried(pr.created.prompt?.replaceAll(`${pulls}/8`, `${pulls}/9`)));
  expect(shown("PR")).toMatchObject({
    agents: [{ startedWith: `${pulls}/8\n${forge}/2` }, { startedWith: `${pulls}/9\n${forge}/2` }],
  });
  // A second one keeps the correction.
  await retry(fresh);
  expect((await freshAfter(fresh)).created.prompt).toBe(fresh.created.prompt);
});

// The run would stand still otherwise, with nothing to see.
test("a fresh agent fails with the reason when Paseo can't look it up, until Continue", async ({
  paseo,
  workspaceId,
  refine,
  retry,
  freshAfter,
  shown,
}) => {
  paseo.cannotLookUpAny = "Timed out waiting for the daemon";
  await retry(refine);
  await expect
    .poll(() => shown("Refine")?.agents.at(-1)?.failure)
    .toEqual([{ title: "Its start failed", detail: "Timed out waiting for the daemon", inSettings: false }]);
  paseo.cannotLookUpAny = undefined;
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await freshAfter(refine);
});

const map = `${folder}/map.md`;
const ticket = (file: string, title: string, type: string) => ({
  reference: `${folder}/issues/${file}.md`,
  title,
  type,
});
const law = ticket("01-what-the-law-asks", "What does the law ask?", "research");
const wording = ticket("02-wording", "What does the mail say?", "grilling");
const rhythm = ticket("04-rhythm", "How often is there a mail?", "grilling");

const mapTest = test.extend<{ refine: Agent }>({
  refine: async ({ paseo, workspaceId }, use) => {
    commit(paseo.workspace(workspaceId).directory, map, ...[law, wording, rhythm].map(({ reference }) => reference));
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
});

const titlesOf = ({ agents }: { agents: Agent[] }) => agents.map(({ created }) => created.title);

mapTest(
  "a fresh ticket agent takes over the ticket and its place under the cap",
  async ({ paseo, refine, finish, retry, freshAfter, shown }) => {
    paseo.settings = { rows: { default: fake }, parallelConversations: 1 };
    await finish(refine, { map, workable: [law, wording, rhythm] });
    const lawyer = await paseo.waitForAgent(law.title);
    const writer = await paseo.waitForAgent(wording.title);
    await retry(writer);
    const fresh = await freshAfter(writer);
    expect(fresh.created.prompt).toBe(retried(writer.created.prompt));
    expect(fresh.created.labels).toEqual(writer.created.labels);
    await aWhile();
    // The third ticket still waits, and the other agent works on.
    expect(titlesOf(paseo)).toEqual(["Refine", law.title, wording.title, wording.title]);
    expect(lawyer.isInTurn).toBe(true);
    expect(shown("Work the map")).toMatchObject({ waitingTickets: [{ title: rhythm.title }] });

    await finish(fresh, { outcome: "closed", workable: [] });
    await paseo.waitForAgent(rhythm.title);
  },
);

mapTest("a failed ticket agent that was replaced holds nothing back", async ({ paseo, refine, finish, retry }) => {
  paseo.settings = { rows: { default: fake }, parallelConversations: 1 };
  await finish(refine, { map, workable: [law, wording] });
  const lawyer = await paseo.waitForAgent(law.title);
  const writer = await paseo.waitForAgent(wording.title);
  lawyer.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await finish(writer, { outcome: "closed", workable: [rhythm] });
  await aWhile();
  expect(titlesOf(paseo)).toEqual(["Refine", law.title, wording.title]);
  await retry(lawyer);
  await paseo.waitForAgent(rhythm.title);
});

mapTest(
  "Retry leaves another failed agent as it is, unless the run was stopped",
  async ({ paseo, refine, finish, retry, freshAfter, stop, shown }) => {
    await finish(refine, { map, workable: [law, wording] });
    const lawyer = await paseo.waitForAgent(law.title);
    const writer = await paseo.waitForAgent(wording.title);
    for (const agent of [lawyer, writer])
      agent.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
    await retry(writer);
    const second = await freshAfter(writer);
    await expect.poll(() => states(shown("Work the map"))).toEqual(["failed", "replaced, stopped", "running"]);
    expect(lawyer.messages).toEqual([]);

    await stop();
    await retry(lawyer);
    await freshAfter(lawyer);
    await expect.poll(() => second.messages.map(({ text }) => text)).toEqual([STOPPED]);
    expect([lawyer, writer].map(({ messages }) => messages)).toEqual([[], []]);
  },
);

mapTest(
  "a ticket that was set by hand before an agent worked on it is neither offered for Retry nor started by it",
  async ({ paseo, workspaceId, refine, finish, stop, retry, freshAfter, shown }) => {
    paseo.settings = { rows: { default: fake }, parallelConversations: 1 };
    await finish(refine, { map, workable: [law, wording, rhythm] });
    const lawyer = await paseo.waitForAgent(law.title);
    await paseo.waitForAgent(wording.title);
    const byHand = { workspaceId, stage: "workTheMap", field: "ticket", value: rhythm.reference } as const;
    expect(await paseo.plugin.call(setResultRpc, byHand)).toEqual({ refused: null });
    const isRhythm = ({ name }: { name: string }) => name === rhythm.title;
    const set = shown("Work the map")?.agents.find(isRhythm);
    expect(set).toMatchObject({ created: false, setByHand: true });
    expect(set).not.toHaveProperty("retry");
    const gone = { refused: "The run no longer waits for this agent, so it can't be replaced." };
    expect(await paseo.plugin.call(retryRpc, { agentId: set?.id ?? "", ...AS_IT_IS })).toEqual(gone);
    await stop();
    await retry(lawyer);
    await freshAfter(lawyer);
    await aWhile();
    expect(titlesOf(paseo)).toEqual(["Refine", law.title, wording.title, law.title]);
    expect(shown("Work the map")?.agents.filter(isRhythm)).toEqual([set]);
  },
);

mapTest(
  "a fresh map agent decides whether the map is complete",
  async ({ paseo, refine, finish, retry, freshAfter }) => {
    await finish(refine, { map, workable: [law] });
    const reason = "The office has to answer first";
    await finish(await paseo.waitForAgent(law.title), { outcome: "handed back", reason, workable: [] });
    const old = await paseo.waitForAgent("Map agent");
    expect(old.created.prompt).toContain(reason);
    await retry(old);
    const fresh = await freshAfter(old);
    expect(fresh.created.prompt).toBe(retried(old.created.prompt));
    await aWhile();
    expect(titlesOf(paseo)).toEqual(["Refine", law.title, "Map agent", "Map agent"]);
    await finish(fresh, { complete: true });
    expect(suffixOf(await paseo.waitForAgent("Spec"))).toBe(storedPrompt("spec").replace("briefing.md", "map.md"));
  },
);

mapTest(
  "a ticket agent's ticket and map can be corrected",
  async ({ paseo, refine, finish, retry, freshAfter, shown }) => {
    const other = `${folder}/other-map.md`;
    commit(paseo.workspace(refine.workspaceId).directory, other);
    await finish(refine, { map, workable: [law, wording] });
    const lawyer = await paseo.waitForAgent(law.title);
    await paseo.waitForAgent(wording.title);
    expect(shown("Work the map")).toMatchObject({
      agents: [
        { retry: { references: [reference("ticket", "Ticket", law.reference), reference("map", "Map", map)] } },
        {},
      ],
    });
    expect(await retry(lawyer, { corrections: [{ id: "ticket", value: wording.reference }] })).toEqual({
      refused: `Another agent of this run works on ${wording.reference} or will do so.`,
    });
    await retry(lawyer, {
      corrections: [
        { id: "ticket", value: rhythm.reference },
        { id: "map", value: other },
      ],
    });
    const fresh = await freshAfter(lawyer);
    expect(fresh.created.labels).toMatchObject({ "deliverer/ticket": rhythm.reference });
    const corrected = lawyer.created.prompt?.replaceAll(law.reference, rhythm.reference).replaceAll(map, other);
    expect(fresh.created.prompt).toBe(retried(corrected));

    // The map of all that follows, Spec's too.
    await finish(
      paseo.agents.find(({ created }) => created.title === wording.title)!,
      {
        outcome: "closed",
        workable: [],
      },
    );
    await finish(fresh, { outcome: "closed", workable: [] });
    const mapAgent = await paseo.waitForAgent("Map agent");
    expect(mapAgent.created.prompt).toContain(`Read the whole map ${other}`);
    await expect
      .poll(() => shown("Work the map")?.agents.at(-1)?.retry?.references)
      .toEqual([reference("map", "Map", other)]);
  },
);

// The human copies an address from the browser, and an agent reports another one.
mapTest(
  "another spelling of a ticket gets no second agent after a correction either",
  async ({ paseo, refine, finish, retry, freshAfter }) => {
    const at = (number: number, end = "") => `${forge}/${number}${end}`;
    await finish(refine, { map, workable: [law, { ...wording, reference: at(3) }] });
    const lawyer = await paseo.waitForAgent(law.title);
    const writer = await paseo.waitForAgent(wording.title);
    const taken = at(3, "#issuecomment-1");
    expect(await retry(lawyer, { corrections: [{ id: "ticket", value: taken }] })).toEqual({
      refused: `Another agent of this run works on ${taken} or will do so.`,
    });
    await retry(lawyer, { corrections: [{ id: "ticket", value: at(4, "#issuecomment-2") }] });
    await freshAfter(lawyer);
    await finish(writer, { outcome: "closed", workable: [{ ...law, reference: at(4) }] });
    await aWhile();
    expect(titlesOf(paseo)).toEqual(["Refine", law.title, wording.title, law.title]);
  },
);

const KINDS = {
  "a stage's agent": async (_: Paseo, refine: Agent) => refine,
  "a ticket agent": async (paseo: Paseo, refine: Agent) => {
    await refine.callTool("deliverer_report", { map, workable: [law] });
    refine.endTurn();
    return paseo.waitForAgent(law.title);
  },
  "the map agent": async (paseo: Paseo, refine: Agent) => {
    await refine.callTool("deliverer_report", { map, workable: [] });
    refine.endTurn();
    return paseo.waitForAgent("Map agent");
  },
};

const BEFORE = {
  running: async () => {},
  "waiting for the human": async (agent: Agent) => {
    await agent.callTool("deliverer_ask", { questions: [question("By mail?")] });
    agent.endTurn();
  },
  failed: async (agent: Agent) => agent.endTurn({ kind: "failed", error: { message: "You've hit your limit" } }),
  stopped: async (_: Agent, stop: () => Promise<void>) => stop(),
};

mapTest.for(
  Object.entries(KINDS).flatMap(([kind, find]) =>
    Object.entries(BEFORE).map(([state, reach]) => ({ kind, state, find, reach })),
  ),
)(
  "$kind is replaced in a run that is $state",
  async ({ state, find, reach }, { paseo, workspaceId, refine, retry, freshAfter, stop }) => {
    const old = await find(paseo, refine);
    await reach(old, stop);
    const { events } = paseo.plugin.watch(allRunsSubscription, {});
    const standing = () => events.at(-1)?.runs[0]?.state;
    await expect.poll(standing).toBe(state === "waiting for the human" ? "waiting" : state);
    expect(await retry(old)).toEqual({ refused: null });
    const fresh = await freshAfter(old);
    expect(fresh.created.prompt).toBe(retried(old.created.prompt));
    await expect.poll(standing).toBe("running");
    await aWhile();
    expect(old.isInTurn).toBe(false);
    expect(paseo.agents.filter(({ isInTurn }) => isInTurn)).toEqual([fresh]);
    const stages = paseo.plugin.watch(runSubscription, { workspaceId }).events[0]?.run?.stages ?? [];
    expect(stages.flatMap(({ agents }) => agents).filter(({ replaced }) => replaced)).toMatchObject([
      { id: old.id, state: "stopped" },
    ]);
  },
);

test("the next Retry waits until every agent before it has stopped", async ({ paseo, refine, retry, shown }) => {
  let end = () => {};
  paseo.cancelTakes = new Promise((resolve) => (end = resolve));
  await retry(refine);
  const next = () => shown("Refine")?.agents.at(-1)?.id ?? "";
  await expect.poll(next).not.toBe(refine.id);
  await paseo.plugin.call(retryRpc, { agentId: next(), ...AS_IT_IS });
  await aWhile();
  expect(refine.isInTurn).toBe(true);
  expect(paseo.agents).toEqual([refine]);
  end();
  await expect.poll(() => paseo.agents).toHaveLength(2);
  await aWhile();
  expect(paseo.agents.map(({ id }) => id)).toEqual([refine.id, next()]);
});

test("a fresh agent knows of the one before it also if Paseo refused to start that one meanwhile", async ({
  paseo,
  workspaceId,
  refine,
  retry,
  shown,
}) => {
  paseo.cannotStart = "The model is not available";
  await retry(refine);
  await expect.poll(() => shown("Refine")?.state).toBe("failed");
  const refused = shown("Refine")?.agents.at(-1)?.id ?? "";
  paseo.cannotStart = undefined;
  let refuse = () => {};
  paseo.refusalTakes = new Promise((resolve) => (refuse = resolve));
  paseo.settings = settings({ default: { ...fake, model: "small" } });
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await aWhile();
  await paseo.plugin.call(retryRpc, { agentId: refused, ...AS_IT_IS });
  refuse();
  await expect.poll(() => paseo.agents).toHaveLength(2);
  await aWhile();
  expect(paseo.agents).toHaveLength(2);
  expect(paseo.agents[1]?.created.prompt).toBe(
    retried(refine.created.prompt)?.replaceAll("provider `fake/large`", "provider `fake/small`"),
  );
});
