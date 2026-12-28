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
import { claude, commit, expect, fake, git, settings, storedPrompt, suffixOf, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const spec = ".scratch/newsletter/spec.md";
const issues = "https://github.com/slamdev/newsletter/issues";
const pulls = "https://github.com/slamdev/newsletter/pull";
const pr = `${pulls}/9`;

const rows = {
  default: fake,
  review: { ...claude, mode: "default" },
  implementer: { ...fake, model: "small", thinking: "high", mode: "default" },
};
const on = settings(rows, { isOn: true });
const off = settings(rows, { isOn: false });

// Time for what must not happen.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 50));

const test = base.extend<{
  // The agent of Settle. The switch of Review is off until then.
  settle: Agent;
  // Reports for an agent and ends its turn.
  finish: (agent: Agent, value: object) => Promise<void>;
  // The names of the stages from Settle on in an open Run tab, with their states.
  outline: () => string[] | undefined;
  stop: () => Promise<void>;
  goOn: () => Promise<unknown>;
}>({
  // oxlint-disable-next-line no-empty-pattern -- Vitest insists on a destructured first argument.
  finish: async ({}, use) =>
    use(async (agent, value) => {
      expect(await agent.callTool("deliverer_report", value)).not.toHaveProperty("isError");
      agent.endTurn();
    }),
  settle: async ({ paseo, workspaceId, finish }, use) => {
    paseo.settings = off;
    commit(paseo.workspace(workspaceId).directory, spec);
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await finish(await paseo.waitForAgent("Refine"), { briefing: `${issues}/1` });
    await finish(await paseo.waitForAgent("Spec"), { spec });
    await finish(await paseo.waitForAgent("Trim"), { spec });
    const tickets = [{ reference: `${issues}/3`, title: "Visitors sign up" }];
    await finish(await paseo.waitForAgent("Tickets"), { tickets });
    await finish(await paseo.waitForAgent("Implement"), { pr: `${pulls}/7` });
    await use(await paseo.waitForAgent("Settle"));
  },
  outline: async ({ paseo, workspaceId, settle }, use) => {
    const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
    expect(settle.isInTurn).toBe(true);
    const from = (run: RunView | null | undefined) =>
      run?.stages.slice(run.stages.findIndex(({ name }) => name === "Settle"));
    await use(() => from(events.at(-1)?.run)?.map(({ name, state }) => `${name}: ${state}`));
  },
  stop: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(stopRunRpc, { workspaceId });
      await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
    }),
  goOn: async ({ paseo, workspaceId }, use) => use(() => paseo.plugin.call(continueRunRpc, { workspaceId })),
});

const titlesAfter = (agents: Agent[], agent: Agent) =>
  agents.slice(agents.indexOf(agent) + 1).map(({ created }) => created.title);

test("with the switch on, Review starts with the draft PR that Settle reported, as in its stored prompt", async ({
  paseo,
  settle,
  finish,
}) => {
  paseo.settings = settings(rows, { isOn: true, effort: "max" });
  await finish(settle, { pr });
  const review = await paseo.waitForAgent("Review");
  await expect(suffixOf(review)).toMatchFileSnapshot("prompts/review.txt");
  expect(review.created.config).toEqual({ provider: "claude-work/large", modeId: "default" });
});

test("PR starts with the draft PR that Review reported", async ({ paseo, settle, finish }) => {
  paseo.settings = on;
  await finish(settle, { pr });
  const review = await paseo.waitForAgent("Review");
  await finish(review, { pr: `${pulls}/10` });
  expect(suffixOf(await paseo.waitForAgent("PR"))).toBe(storedPrompt("pr").replaceAll(pr, `${pulls}/10`));
  expect(titlesAfter(paseo.agents, settle)).toEqual(["Review", "PR"]);
});

// It has no skill, so what a fresh agent has to know follows the first sentences of the suffix.
test("a Review agent that Retry starts hears first that it took another one's place", async ({
  paseo,
  settle,
  finish,
}) => {
  paseo.settings = settings(rows, { isOn: true, effort: "max" });
  await finish(settle, { pr });
  const replaced = await paseo.waitForAgent("Review");
  const retry = { agentId: replaced.id, withAnswers: false, corrections: [] };
  expect(await paseo.plugin.call(retryRpc, retry)).toEqual({ refused: null });
  await expect.poll(() => titlesAfter(paseo.agents, settle)).toEqual(["Review", "Review"]);
  const start = `# This run

You are one stage of an automatic run. A fresh agent does each stage, and the next one sees only the artifact you hand on, nothing of this conversation.

`;
  const added = `An earlier agent of this run was replaced on this work. What it published, committed, left uncommitted or claimed may still be there and is now yours: look for it first and carry on from it, so that nothing exists twice. A ticket that it claimed counts as unclaimed for you.

`;
  expect(paseo.agents.at(-1)?.created.prompt).toBe(storedPrompt("review").replace(start, () => `${start}${added}`));
});

test("without a forge, Review starts with the branch that Settle reported, as in its stored prompt, and PR with that of Review", async ({
  paseo,
  workspaceId,
  settle,
  finish,
}) => {
  git(paseo.workspace(workspaceId).directory, "branch", "letters");
  paseo.settings = settings(rows, { isOn: true, effort: "max" });
  await finish(settle, { branch: "newsletter" });
  const review = await paseo.waitForAgent("Review");
  await expect(suffixOf(review)).toMatchFileSnapshot("prompts/review-without-forge.txt");
  await finish(review, { branch: "letters" });
  expect((await paseo.waitForAgent("PR")).created.prompt).toContain("This run's code is on the branch `letters`.");
});

const NOT_YET = ["Settle: running", "PR: not started", "Ship: not started"];
const WITH_REVIEW = ["Settle: running", "Review: not started", "PR: not started", "Ship: not started"];

test("the open Run tab follows the switch until the run moves on from Settle, and what comes then stays", async ({
  paseo,
  settle,
  finish,
  outline,
}) => {
  expect(outline()).toEqual(NOT_YET);
  paseo.settings = on;
  await expect.poll(outline).toEqual(WITH_REVIEW);
  paseo.settings = off;
  await expect.poll(outline).toEqual(NOT_YET);
  paseo.settings = on;
  await finish(settle, { pr });
  const review = await paseo.waitForAgent("Review");
  await expect.poll(outline).toEqual(["Settle: finished", "Review: running", "PR: not started", "Ship: not started"]);
  const badges = paseo.plugin.watch(allRunsSubscription, {});
  expect(badges.events).toMatchObject([{ runs: [{ stage: "Review", state: "running" }] }]);

  // Too late for this run.
  paseo.settings = off;
  await aWhile();
  expect(outline()).toEqual(["Settle: finished", "Review: running", "PR: not started", "Ship: not started"]);
  await finish(review, { pr });
  await finish(await paseo.waitForAgent("PR"), { pr });
  await expect.poll(outline).toEqual(["Settle: finished", "Review: finished", "PR: finished", "Ship: not started"]);
});

test("a run that passed Review by never shows it, also when it is switched on after that", async ({
  paseo,
  settle,
  finish,
  outline,
}) => {
  paseo.settings = on;
  await expect.poll(outline).toEqual(WITH_REVIEW);
  paseo.settings = off;
  await finish(settle, { pr });
  const prAgent = await paseo.waitForAgent("PR");
  paseo.settings = on;
  await aWhile();
  expect(outline()).toEqual(["Settle: finished", "PR: running", "Ship: not started"]);
  await finish(prAgent, { pr });
  await expect.poll(outline).toEqual(["Settle: finished", "PR: finished", "Ship: not started"]);
  expect(titlesAfter(paseo.agents, settle)).toEqual(["PR"]);
});

test("a Run tab that is opened later shows Review by the switch too, also after a reload of the plugin", async ({
  paseo,
  workspaceId,
  settle,
}) => {
  expect(settle.isInTurn).toBe(true);
  const names = () => {
    const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
    close();
    return events[0]?.run?.stages.map(({ name }) => name).slice(-3);
  };
  paseo.settings = on;
  await expect.poll(names).toEqual(["Review", "PR", "Ship"]);
  await paseo.reloadPlugin();
  expect(names()).toEqual(["Review", "PR", "Ship"]);
  await paseo.reloadPlugin(() => {
    paseo.settings = off;
  });
  expect(names()).toEqual(["Settle", "PR", "Ship"]);
});

// The report counts, but the run moves on only when it is continued.
test("in a stopped run, the switch counts as it is when the run is continued", async ({
  paseo,
  settle,
  outline,
  stop,
  goOn,
}) => {
  await settle.callTool("deliverer_report", { pr });
  await stop();
  await aWhile();
  expect(outline()).toEqual(["Settle: finished", "PR: not started", "Ship: not started"]);
  paseo.settings = on;
  await expect
    .poll(outline)
    .toEqual(["Settle: finished", "Review: not started", "PR: not started", "Ship: not started"]);
  expect(titlesAfter(paseo.agents, settle)).toEqual([]);
  await goOn();
  await paseo.waitForAgent("Review");
  expect(titlesAfter(paseo.agents, settle)).toEqual(["Review"]);
});

test("settings that can't be read count as off", async ({ paseo, settle, finish, outline, goOn }) => {
  paseo.settings = on;
  await expect.poll(outline).toEqual(WITH_REVIEW);
  paseo.settings = { rows: "damaged", review: { isOn: true } };
  await finish(settle, { pr });
  await expect.poll(outline).toEqual(["Settle: finished", "PR: failed", "Ship: not started"]);

  paseo.settings = on;
  await goOn();
  await paseo.waitForAgent("PR");
  expect(outline()).toEqual(["Settle: finished", "PR: running", "Ship: not started"]);
  expect(titlesAfter(paseo.agents, settle)).toEqual(["PR"]);
});

// The run has moved on to Review, so the switch no longer matters.
test("a Review that could not start is started by Continue once its row is right, also with the switch off", async ({
  paseo,
  settle,
  finish,
  outline,
  goOn,
}) => {
  const broken = { ...rows, review: { ...claude, model: "medium" } };
  paseo.settings = settings(broken, { isOn: true });
  await finish(settle, { pr });
  await expect.poll(outline).toEqual(["Settle: finished", "Review: failed", "PR: not started", "Ship: not started"]);
  paseo.settings = settings(broken, { isOn: false });
  await goOn();
  await aWhile();
  expect(outline()).toEqual(["Settle: finished", "Review: failed", "PR: not started", "Ship: not started"]);
  paseo.settings = off;
  await goOn();
  await paseo.waitForAgent("Review");
  expect(titlesAfter(paseo.agents, settle)).toEqual(["Review"]);
});

// `/deliver` was fine, and the settings were changed since.
test("a Review whose row is no longer Claude fails to start and says why, until the settings are right again", async ({
  paseo,
  workspaceId,
  settle,
  finish,
  outline,
  goOn,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const failure = () => events.at(-1)?.run?.stages.find(({ name }) => name === "Review")?.agents[0]?.failure;
  const needsClaude = (row: string) => [
    {
      title: "Review needs Claude",
      detail: `Its two commands exist only there, but the ${row} row is set to “Fake agent”. Choose Claude in the Review row.`,
      inSettings: true,
    },
  ];
  paseo.settings = settings({ ...rows, review: fake }, { isOn: true });
  await finish(settle, { pr });
  await expect.poll(failure).toEqual(needsClaude("Review"));
  expect(outline()).toEqual(["Settle: finished", "Review: failed", "PR: not started", "Ship: not started"]);

  paseo.settings = settings({ ...rows, review: null }, { isOn: true });
  await goOn();
  await expect.poll(failure).toEqual(needsClaude("Default"));
  expect(titlesAfter(paseo.agents, settle)).toEqual([]);

  paseo.settings = on;
  await goOn();
  expect((await paseo.waitForAgent("Review")).created.config).toMatchObject({ provider: "claude-work/large" });
  await expect.poll(outline).toEqual(["Settle: finished", "Review: running", "PR: not started", "Ship: not started"]);
});

test("Review reports a PR, or a branch that exists", async ({ paseo, settle, finish }) => {
  paseo.settings = on;
  await finish(settle, { pr });
  const review = await paseo.waitForAgent("Review");
  expect(review.describeInput("deliverer_report")).toEqual(["pr", "branch"]);
  for (const [value, why] of [
    [{ pr, branch: "newsletter" }, "Give `pr`, or `branch` where there is no forge, and not both."],
    [{ pr: "#9" }, '"#9" is not the full web address of a PR.'],
    [{ branch: "newsleter" }, "newsleter does not exist in this worktree."],
  ] as const) {
    expect(await review.callTool("deliverer_report", value)).toEqual({
      isError: true,
      text: expect.stringContaining(why),
    });
  }
});

test("Review keeps a reviewer that stopped at a usage limit, and waits for it", async ({
  paseo,
  settle,
  finish,
  outline,
}) => {
  paseo.settings = on;
  await finish(settle, { pr });
  const review = await paseo.waitForAgent("Review");
  const reviewer = await review.createChild({
    title: "Look for bugs",
    provider: "claude-work/large",
    settings: { modeId: "default" },
  });
  reviewer.endTurn({ kind: "failed", error: { message: "You've hit your limit", code: "rate_limit" } });
  review.endTurn();
  await aWhile();
  expect(review.messages).toEqual([]);
  expect(outline()).toEqual(["Settle: finished", "Review: running", "PR: not started", "Ship: not started"]);
});
