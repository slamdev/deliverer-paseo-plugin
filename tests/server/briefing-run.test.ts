import { mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { allRunsSubscription, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import { commit, expect, fake, git, settings, storedPrompt, suffixOf, test as base } from "./test";

const ACCEPTED = { text: "Accepted. The run moves on without you. End your turn." };
const work = "Visitors leave their address to get the newsletter";
const folder = ".scratch/newsletter";
const briefing = `${folder}/briefing.md`;
const spec = `${folder}/spec.md`;
const title = "Visitors get the newsletter";
const tickets = [
  { reference: `${folder}/issues/01-sign-up.md`, title: "Visitors sign up" },
  { reference: `${folder}/issues/02-leave.md`, title: "Visitors leave again" },
];

const report = (agent: Agent, value: object) => agent.callTool("deliverer_report", value);

// `play` reports for a stage's agent, ends its turn and gives the agent of the stage after it.
const test = base.extend<{
  play: (agent: Agent, value: object, next: string) => Promise<Agent>;
  trimAgent: Agent;
  ticketsAgent: Agent;
}>({
  play: async ({ paseo }, use) =>
    use(async (agent, value, next) => {
      expect(await report(agent, value)).toEqual(ACCEPTED);
      agent.endTurn();
      return paseo.waitForAgent(next);
    }),
  // The agent of the third stage, with all files that a run publishes before it reports.
  trimAgent: async ({ paseo, workspaceId, play }, use) => {
    paseo.settings = settings({
      default: fake,
      trim: { ...fake, model: "small", thinking: "high" },
      implementer: { ...fake, model: "small", thinking: "high", mode: "default" },
    });
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    const refine = await paseo.waitForAgent("Refine");
    commit(paseo.workspace(workspaceId).directory, briefing, spec, ...tickets.map(({ reference }) => reference));
    await use(await play(await play(refine, { briefing }, "Spec"), { spec, title }, "Trim"));
  },
  ticketsAgent: async ({ play, trimAgent }, use) => use(await play(trimAgent, { spec }, "Tickets")),
});

// Its child agents get the settings of its own row.
test("Trim starts with the spec, as in its stored prompt", async ({ trimAgent }) => {
  await expect(suffixOf(trimAgent)).toMatchFileSnapshot("prompts/trim.txt");
  expect(trimAgent.created.config).toEqual({ provider: "fake/small", modeId: "auto", thinkingOptionId: "high" });
});

test("Trim reports a spec that exists", async ({ trimAgent }) => {
  expect(trimAgent.describeInput("deliverer_report")).toEqual(["spec"]);
  expect(await report(trimAgent, { spec: `${folder}/trimmed.md` })).toEqual({
    isError: true,
    text: `Not accepted: ${folder}/trimmed.md does not exist in this worktree. Correct it and report again.`,
  });
  expect(await report(trimAgent, { spec })).toEqual(ACCEPTED);
});

test("Tickets starts with the spec, as in its stored prompt", async ({ ticketsAgent }) => {
  await expect(suffixOf(ticketsAgent)).toMatchFileSnapshot("prompts/tickets.txt");
});

// Mostly the one that Trim was given, but what counts is what it reports.
test("Tickets starts with the spec that Trim reported", async ({ play, trimAgent }) => {
  const trimmed = "https://github.com/slamdev/newsletter/issues/12";
  const agent = await play(trimAgent, { spec: trimmed }, "Tickets");
  expect(suffixOf(agent)).toBe(storedPrompt("tickets").replaceAll(spec, trimmed));
});

test("Tickets reports at least one ticket, each with a reference that exists and a title", async ({ ticketsAgent }) => {
  const [first, second] = tickets;
  expect(ticketsAgent.describeInput("deliverer_report")).toEqual(["tickets"]);
  for (const value of [[], [{ reference: first?.reference }], [{ ...first, title: "" }], [briefing]]) {
    expect(await report(ticketsAgent, { tickets: value })).toMatchObject({ isError: true });
  }
  expect(await report(ticketsAgent, { tickets: [first, { ...second, reference: "02" }] })).toEqual({
    isError: true,
    text: 'Not accepted: "02" is not the full web address of an issue or the path of a file from the repository root. Correct it and report again.',
  });
  expect(await report(ticketsAgent, { tickets: [first, { ...second, reference: `${folder}/02.md` }] })).toEqual({
    isError: true,
    text: `Not accepted: ${folder}/02.md does not exist in this worktree. Correct it and report again.`,
  });
  expect(await report(ticketsAgent, { tickets })).toEqual(ACCEPTED);
  expect(await report(ticketsAgent, { tickets: [first] })).toMatchObject({
    text: expect.stringContaining(
      `this stage already reported ${first?.reference}, ${second?.reference} and the run has moved on.`,
    ),
  });
});

// Its child agents get the settings of a row of their own.
test("Implement starts with the spec, the tickets and the run's branch, as in its stored prompt", async ({
  play,
  ticketsAgent,
}) => {
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  await expect(suffixOf(implement)).toMatchFileSnapshot("prompts/implement.txt");
  expect(implement.created.config).toEqual({ provider: "fake/large", modeId: "auto" });
});

// Its child agents would be refused one by one otherwise.
test("Implement fails at its start when the row of its child agents no longer works", async ({
  paseo,
  workspaceId,
  ticketsAgent,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  paseo.settings = settings({ default: fake, implementer: { ...fake, model: "fable" } });
  expect(await report(ticketsAgent, { tickets })).toEqual(ACCEPTED);
  ticketsAgent.endTurn();
  const failure = [
    {
      title: "Implementer: this model is no longer offered",
      detail: "The Implementer row is set to “fable”. Choose another model.",
      inSettings: true,
    },
  ];
  await expect
    .poll(() => events.at(-1)?.run?.stages[4])
    .toMatchObject({ state: "failed", agents: [{ created: false, failure }] });
  expect(paseo.agents.at(-1)).toBe(ticketsAgent);
});

const pr = "https://github.com/slamdev/newsletter/pull/9";

test("Settle starts with the draft PR and the spec, as in its stored prompt", async ({ play, ticketsAgent }) => {
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const settle = await play(implement, { pr }, "Settle");
  await expect(suffixOf(settle)).toMatchFileSnapshot("prompts/settle.txt");
  expect(settle.created.config).toEqual({ provider: "fake/large", modeId: "auto" });
});

// A repository without a forge.
test("Settle starts with the branch where there is no PR, as in its stored prompt", async ({ play, ticketsAgent }) => {
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const settle = await play(implement, { branch: "newsletter" }, "Settle");
  await expect(suffixOf(settle)).toMatchFileSnapshot("prompts/settle-without-forge.txt");
});

// Mostly the one that Implement handed on, but what counts is what Settle reports.
test("PR starts with the draft PR that Settle reported, and the spec, as in its stored prompt", async ({
  play,
  ticketsAgent,
}) => {
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const settle = await play(implement, { pr: "https://github.com/slamdev/newsletter/pull/8" }, "Settle");
  await expect(suffixOf(await play(settle, { pr }, "PR"))).toMatchFileSnapshot("prompts/pr.txt");
});

test("PR starts with the branch where there is no PR, as in its stored prompt", async ({
  paseo,
  workspaceId,
  play,
  ticketsAgent,
}) => {
  git(paseo.workspace(workspaceId).directory, "branch", "letters");
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const settle = await play(implement, { branch: "letters" }, "Settle");
  const agent = await play(settle, { branch: "newsletter" }, "PR");
  await expect(suffixOf(agent)).toMatchFileSnapshot("prompts/pr-without-forge.txt");
});

// These hand on the same.
for (const stage of ["Implement", "Settle", "PR"]) {
  test(`${stage} reports a PR, or a branch that exists`, async ({ play, ticketsAgent }) => {
    const implement = await play(ticketsAgent, { tickets }, "Implement");
    let agent = implement;
    for (const next of ["Settle", "PR"]) if (agent.created.title !== stage) agent = await play(agent, { pr }, next);
    expect(agent.describeInput("deliverer_report")).toEqual(["pr", "branch"]);
    for (const value of [{}, { pr, branch: "newsletter" }]) {
      expect(await report(agent, value)).toEqual({
        isError: true,
        text: expect.stringContaining("Give `pr`, or `branch` where there is no forge, and not both."),
      });
    }
    const refusals = [
      [{ pr: "#9" }, '"#9" is not the full web address of a PR.'],
      [{ pr: spec }, `"${spec}" is not the full web address of a PR.`],
      [{ branch: `${pr}/files` }, `"${pr}/files" is not the name of a branch.`],
      [{ branch: "newsleter" }, "newsleter does not exist in this worktree."],
    ] as const;
    for (const [value, why] of refusals) {
      expect(await report(agent, value)).toEqual({
        isError: true,
        text: `Not accepted: ${why} Correct it and report again.`,
      });
    }
    expect(await report(agent, { branch: "newsletter" })).toEqual(ACCEPTED);
  });
}

// The human goes on asking why something was done, and an agent then likes to report again.
test("a finished run has a summary, and writing to its agents changes nothing in it", async ({
  paseo,
  workspaceId,
  play,
  ticketsAgent,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const all = paseo.plugin.watch(allRunsSubscription, {});
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const prAgent = await play(await play(implement, { pr }, "Settle"), { pr }, "PR");
  const merge = await play(prAgent, { pr }, "Merge");
  const rollout = await play(merge, { merged: true }, "Rollout");
  expect(await report(rollout, { ending: "shipped" })).toEqual(ACCEPTED);
  expect(events.at(-1)?.run?.summary).toBeNull();

  rollout.endTurn();
  const root = realpathSync(paseo.workspace(workspaceId).directory);
  const summary = { root, ending: "shipped", pr, branch: null, briefing, map: null, spec, tickets };
  await expect.poll(() => events.at(-1)?.run?.summary).toEqual(summary);
  const finished = events.at(-1);
  expect(finished?.run?.stages.map(({ agents }) => agents.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);

  expect(finished?.run?.stages.map(({ state }) => state)).toEqual(Array(9).fill("finished"));
  // There was no map to work.
  const names = ["Refine", "Spec", "Trim", "Tickets", "Implement", "Settle", "PR", "Merge", "Rollout"];
  expect(finished?.run?.stages.map(({ name }) => name)).toEqual(names);

  const lateReports = new Map<Agent, object>([
    [prAgent, { branch: "newsletter" }],
    [merge, { ending: "closed" }],
    [rollout, { ending: "failed" }],
  ]);
  for (const agent of paseo.agents) {
    await agent.hear("Why?");
    expect(await report(agent, lateReports.get(agent) ?? { pr })).not.toEqual(ACCEPTED);
    agent.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(paseo.agents).toHaveLength(9);
  expect(events.at(-1)).toEqual(finished);
  expect(all.events.at(-1)).toEqual({
    runs: [{ workspaceId, stage: "Rollout", state: "finished", ending: "shipped", questions: 0 }],
    isChange: true,
  });

  await paseo.reloadPlugin();
  expect(paseo.plugin.watch(runSubscription, { workspaceId }).events).toEqual([finished]);
});

// Nothing is left that could wait for the run to go on.
test("a run whose last agent has reported finishes in spite of a stop, and can't be stopped after that", async ({
  paseo,
  workspaceId,
  play,
  ticketsAgent,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const all = paseo.plugin.watch(allRunsSubscription, {});
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const prAgent = await play(await play(implement, { pr }, "Settle"), { pr }, "PR");
  const rollout = await play(await play(prAgent, { pr }, "Merge"), { merged: true }, "Rollout");
  await report(rollout, { ending: "shipped" });
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.summary).toMatchObject({ pr });

  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(events.at(-1)?.run).not.toHaveProperty("stopped");
  expect(all.events.at(-1)).toMatchObject({ runs: [{ stage: "Rollout", state: "finished" }] });
});

// What a stage started with stays, whatever it reports itself.
test("the Run tab shows what each stage started with", async ({ paseo, workspaceId, play, ticketsAgent }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const settle = await play(implement, { branch: "newsletter" }, "Settle");
  const prAgent = await play(settle, { branch: "newsletter" }, "PR");
  await play(await play(prAgent, { pr }, "Merge"), { merged: true }, "Rollout");
  expect(events.at(-1)?.run?.stages.map(({ agents }) => agents[0]?.startedWith)).toEqual([
    work,
    briefing,
    spec,
    spec,
    `${spec}\n${folder}/issues/01-sign-up.md: Visitors sign up\n${folder}/issues/02-leave.md: Visitors leave again`,
    `newsletter\n${spec}`,
    `newsletter\n${spec}`,
    `${pr}\n${spec}`,
    `${pr}\n${spec}`,
  ]);
});

test("the summary names the branch where there is no PR", async ({ paseo, workspaceId, play, ticketsAgent }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const settle = await play(implement, { branch: "newsletter" }, "Settle");
  const prAgent = await play(settle, { branch: "newsletter" }, "PR");
  await report(prAgent, { branch: "newsletter" });
  prAgent.endTurn();
  await expect.poll(() => events.at(-1)?.run?.summary).toMatchObject({ pr: null, branch: "newsletter" });
});

// Paths start at the repository root, and Paseo opens a link from the workspace's folder.
test("the summary says where paths start when the workspace is a folder below", async ({
  paseo,
  workspaceId,
  play,
  ticketsAgent,
}) => {
  const workspace = paseo.workspace(workspaceId);
  const root = realpathSync(workspace.directory);
  workspace.directory = path.join(root, "website");
  mkdirSync(workspace.directory);
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const implement = await play(ticketsAgent, { tickets }, "Implement");
  const prAgent = await play(await play(implement, { pr }, "Settle"), { pr }, "PR");
  const rollout = await play(await play(prAgent, { pr }, "Merge"), { merged: true }, "Rollout");
  await report(rollout, { ending: "shipped" });
  rollout.endTurn();
  await expect.poll(() => events.at(-1)?.run?.summary).toMatchObject({ root, spec });
});
