import { readFileSync } from "node:fs";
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
import type { Agent } from "./stand-in/agents";
import { commit, expect, fake, git, settings, test as base, write } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter/issues";
const folder = ".scratch/newsletter";
const explore = { title: "Explore", provider: "fake/large" };

// Word for word from the spec.
const REPLACED =
  "An earlier agent of this run was replaced on this work. What it published, committed, left uncommitted or claimed may still be there and is now yours: look for it first and carry on from it, so that nothing exists twice. A ticket that it claimed counts as unclaimed for you.";
const NO_LONGER = "the run no longer waits for you, because the user replaced you with a fresh agent";
const NOT_ACCEPTED = {
  isError: true,
  text: `Not accepted: ${NO_LONGER}. Leave everything as it is and end your turn.`,
};
const STOPPED =
  "The user stopped this run and has now continued it. Carry on where you left off. A command that was cut off has to be started again.";
const RUN_ENDS = "Where the rules below differ from it, the rules below hold.\n\n";

// A first prompt with what a retry adds to it.
const retried = (prompt: string | undefined, ...added: string[]) =>
  prompt?.replace(RUN_ENDS, () => `${RUN_ENDS}${[REPLACED, ...added].join("\n\n")}\n\n`);
const promptOf = (agent: string) => readFileSync(path.join(import.meta.dirname, `prompts/${agent}.txt`), "utf8");

// Longer than the plugin holds a notification back, for what must not happen.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

const question = (title: string) => ({ title, body: "Decide this", recommended: "Yes" });

type StageView = RunView["stages"][number];

const test = base.extend<{
  refine: Agent;
  retry: (agent: Agent) => Promise<{ refused: string | null }>;
  // The agent that takes the place of another one, once it runs.
  freshAfter: (old: Agent) => Promise<Agent>;
  // Reports, and ends the turn.
  finish: (agent: Agent, value: object) => Promise<void>;
  stop: () => Promise<void>;
  implement: Agent;
  shown: (stage: string) => StageView | undefined;
  leftovers: () => RunView["leftovers"];
}>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
    await use(await paseo.waitForAgent("Refine"));
  },
  retry: async ({ paseo }, use) => use(async ({ id }) => paseo.plugin.call(retryRpc, { agentId: id })),
  freshAfter: async ({ paseo }, use) =>
    use(async (old) => {
      const isNext = (agent: Agent) => agent.created.title === old.created.title && agent !== old && agent.isInTurn;
      await expect.poll(() => paseo.agents.findLast(isNext), { timeout: 5000 }).toBeDefined();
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
  implement: async ({ paseo, refine, finish }, use) => {
    await finish(refine, { briefing: `${forge}/1` });
    await finish(await paseo.waitForAgent("Spec"), { spec: `${forge}/2` });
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
  expect(refine.messages).toEqual([]);
  expect(paseo.notifications).toEqual([]);
});

test("Retry closes the open question round", async ({ paseo, workspaceId, refine, retry, freshAfter, shown }) => {
  await refine.callTool("deliverer_ask", { questions: [question("By mail?")] });
  refine.endTurn();
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  await expect
    .poll(() => events.at(-1)?.runs)
    .toEqual([{ workspaceId, stage: "Refine", state: "waiting", questions: 1 }]);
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

test("a failed stage goes on with the fresh agent", async ({ paseo, implement, retry, freshAfter, shown, finish }) => {
  implement.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await expect.poll(() => shown("Implement")?.state).toBe("failed");
  await retry(implement);
  const fresh = await freshAfter(implement);
  await expect.poll(() => states(shown("Implement"))).toEqual(["replaced, stopped", "running"]);
  expect(shown("Implement")?.state).toBe("running");
  await finish(fresh, { branch: "newsletter" });
  await paseo.waitForAgent("PR");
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
  const failed = () => paseo.plugin.call(retryRpc, { agentId: shown("Spec")?.agents[0]?.id ?? "" });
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
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
  const [starting] = shown("Refine")?.agents ?? [];
  paseo.createTakes = undefined;
  await paseo.plugin.call(retryRpc, { agentId: starting?.id ?? "" });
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
  expect(await paseo.plugin.call(retryRpc, { agentId: "unknown" })).toEqual(refused);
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
    expect([refine, child].map(({ messages }) => messages)).toEqual([[], []]);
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

const map = `${folder}/map.md`;
const ticket = (file: string, title: string, type: string) => ({
  reference: `${folder}/issues/${file}.md`,
  title,
  type,
});
const law = ticket("01-what-the-law-asks", "What does the law ask?", "research");
const wording = ticket("02-wording", "What does the mail say?", "grilling");
const rhythm = ticket("04-rhythm", "How often is there a mail?", "grilling");

const mapTest = test.extend<{ chart: Agent }>({
  chart: async ({ paseo, workspaceId }, use) => {
    commit(paseo.workspace(workspaceId).directory, map, ...[law, wording, rhythm].map(({ reference }) => reference));
    await paseo.plugin.call(startRunRpc, { workspaceId, route: "complex", work });
    await use(await paseo.waitForAgent("Chart"));
  },
});

const titlesOf = ({ agents }: { agents: Agent[] }) => agents.map(({ created }) => created.title);

mapTest(
  "a fresh ticket agent takes over the ticket and its place under the cap",
  async ({ paseo, chart, finish, retry, freshAfter, shown }) => {
    paseo.settings = { rows: { default: fake }, parallelConversations: 1 };
    await finish(chart, { map, workable: [law, wording, rhythm] });
    const lawyer = await paseo.waitForAgent(law.title);
    const writer = await paseo.waitForAgent(wording.title);
    await retry(writer);
    const fresh = await freshAfter(writer);
    expect(fresh.created.prompt).toBe(retried(writer.created.prompt));
    expect(fresh.created.labels).toEqual(writer.created.labels);
    await aWhile();
    // The third ticket still waits, and the other agent works on.
    expect(titlesOf(paseo)).toEqual(["Chart", law.title, wording.title, wording.title]);
    expect(lawyer.isInTurn).toBe(true);
    expect(shown("Work the map")).toMatchObject({ waitingTickets: [{ title: rhythm.title }] });

    await finish(fresh, { outcome: "closed", workable: [] });
    await paseo.waitForAgent(rhythm.title);
  },
);

mapTest("a failed ticket agent that was replaced holds nothing back", async ({ paseo, chart, finish, retry }) => {
  paseo.settings = { rows: { default: fake }, parallelConversations: 1 };
  await finish(chart, { map, workable: [law, wording] });
  const lawyer = await paseo.waitForAgent(law.title);
  const writer = await paseo.waitForAgent(wording.title);
  lawyer.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await finish(writer, { outcome: "closed", workable: [rhythm] });
  await aWhile();
  expect(titlesOf(paseo)).toEqual(["Chart", law.title, wording.title]);
  await retry(lawyer);
  await paseo.waitForAgent(rhythm.title);
});

mapTest(
  "Retry leaves another failed agent as it is, unless the run was stopped",
  async ({ paseo, chart, finish, retry, freshAfter, stop, shown }) => {
    await finish(chart, { map, workable: [law, wording] });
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
  "a fresh map agent decides whether the map is complete",
  async ({ paseo, chart, finish, retry, freshAfter }) => {
    await finish(chart, { map, workable: [law] });
    const reason = "The office has to answer first";
    await finish(await paseo.waitForAgent(law.title), { outcome: "handed back", reason, workable: [] });
    const old = await paseo.waitForAgent("Map agent");
    expect(old.created.prompt).toContain(reason);
    await retry(old);
    const fresh = await freshAfter(old);
    expect(fresh.created.prompt).toBe(retried(old.created.prompt));
    await aWhile();
    expect(titlesOf(paseo)).toEqual(["Chart", law.title, "Map agent", "Map agent"]);
    await finish(fresh, { complete: true });
    expect((await paseo.waitForAgent("Spec")).created.prompt).toBe(promptOf("spec").replace("briefing.md", "map.md"));
  },
);
