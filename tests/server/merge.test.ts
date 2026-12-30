import {
  allRunsSubscription,
  continueRunRpc,
  retryRpc,
  type RunView,
  runSubscription,
  type Standing,
  startRunRpc,
  stopRunRpc,
} from "../../shared/run";
import { changeAnswerRpc, saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import { type ResultField, setResultRpc } from "../../shared/set-result";
import type { StageId } from "../../shared/stages";
import type { Agent } from "./stand-in/agents";
import { commit, expect, fake, git, settings, storedPrompt, suffixOf, test as base, write } from "./test";

const work = "Visitors leave their address to get the newsletter";
const spec = ".scratch/newsletter/spec.md";
const issues = "https://github.com/slamdev/newsletter/issues";
const pulls = "https://github.com/slamdev/newsletter/pull";
const pr = `${pulls}/9`;

const ACCEPTED = { text: "Accepted. The run moves on without you. End your turn." };

// Time for what must not happen, longer than the plugin holds a notification back.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

const question = { title: "Who should review?", body: "Rolled out means a release", recommended: "Nobody, merge it" };

const implementer = { provider: "fake/small", settings: { modeId: "default", thinkingOptionId: "high" } };

const report = (agent: Agent, value: object) => agent.callTool("deliverer_report", value);

const test = base.extend<{
  finish: (agent: Agent, value: object) => Promise<void>;
  // The agent of PR, in a run whose code is this.
  startPr: (code: object) => Promise<Agent>;
  merge: Agent;
  run: () => RunView | null | undefined;
  stage: (name: string) => RunView["stages"][number] | undefined;
  // The names of the stages from PR on, with their states.
  outline: () => string[] | undefined;
  standing: () => Standing | undefined;
  setByHand: (stage: StageId, field: ResultField, value?: string) => Promise<string | null>;
}>({
  // oxlint-disable-next-line no-empty-pattern -- Vitest insists on a destructured first argument.
  finish: async ({}, use) =>
    use(async (agent, value) => {
      expect(await report(agent, value)).toEqual(ACCEPTED);
      agent.endTurn();
    }),
  startPr: async ({ paseo, workspaceId, finish }, use) =>
    use(async (code) => {
      paseo.settings = settings({
        default: fake,
        merge: { ...fake, mode: "default" },
        implementer: { ...fake, model: "small", thinking: "high", mode: "default" },
      });
      commit(paseo.workspace(workspaceId).directory, spec);
      await paseo.plugin.call(startRunRpc, { workspaceId, work });
      await finish(await paseo.waitForAgent("Refine"), { briefing: `${issues}/1` });
      await finish(await paseo.waitForAgent("Spec"), { spec });
      await finish(await paseo.waitForAgent("Trim"), { spec });
      const tickets = [{ reference: `${issues}/3`, title: "Visitors sign up" }];
      await finish(await paseo.waitForAgent("Tickets"), { tickets });
      await finish(await paseo.waitForAgent("Implement"), code);
      await finish(await paseo.waitForAgent("Settle"), code);
      return paseo.waitForAgent("PR");
    }),
  merge: async ({ paseo, startPr, finish }, use) => {
    await finish(await startPr({ pr: `${pulls}/8` }), { pr });
    await use(await paseo.waitForAgent("Merge"));
  },
  run: async ({ paseo, workspaceId }, use) =>
    use(() => {
      const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
      close();
      return events[0]?.run;
    }),
  stage: async ({ run }, use) => use((name) => run()?.stages.find((stage) => stage.name === name)),
  outline: async ({ run }, use) =>
    use(() => {
      const stages = run()?.stages ?? [];
      return stages.slice(stages.findIndex(({ name }) => name === "PR")).map(({ name, state }) => `${name}: ${state}`);
    }),
  standing: async ({ paseo }, use) =>
    use(() => {
      const { events, close } = paseo.plugin.watch(allRunsSubscription, {});
      close();
      return events[0]?.runs[0];
    }),
  setByHand: async ({ paseo, workspaceId }, use) =>
    use(async (stage, field, value = "") => {
      const { refused } = await paseo.plugin.call(setResultRpc, { workspaceId, stage, field, value });
      return refused;
    }),
});

const titles = ({ notifications }: { notifications: { title: string }[] }) => notifications.map(({ title }) => title);

test("Merge starts with the PR that PR reported, and the spec, as in its stored prompt", async ({ merge }) => {
  await expect(suffixOf(merge)).toMatchFileSnapshot("prompts/merge.txt");
  expect(merge.created.config).toEqual({ provider: "fake/large", modeId: "default" });
});

test("a branch that PR reports ends the run, which no longer shows Merge then", async ({
  paseo,
  startPr,
  finish,
  run,
  outline,
  standing,
}) => {
  const prAgent = await startPr({ branch: "newsletter" });
  expect(outline()).toEqual(["PR: running"]);
  await finish(prAgent, { branch: "newsletter" });
  await expect.poll(() => run()?.summary).toMatchObject({ pr: null, branch: "newsletter", ending: null });
  await aWhile();
  expect(outline()).toEqual(["PR: finished"]);
  expect(standing()).toMatchObject({ state: "finished" });
  expect(standing()).not.toHaveProperty("ending");
  expect(titles(paseo)).toEqual(["Branch ready"]);
  expect(paseo.agents.at(-1)).toBe(prAgent);
});

// The first PR of a run can be PR's own.
test("Merge starts with a PR that PR opened itself for a branch", async ({ paseo, startPr, finish, run, outline }) => {
  await finish(await startPr({ branch: "newsletter" }), { pr });
  expect(suffixOf(await paseo.waitForAgent("Merge"))).toBe(storedPrompt("merge"));
  expect(outline()).toEqual(["PR: finished", "Merge: running"]);
  expect(run()?.summary).toBeNull();
});

// A PR without a forge would be reported as a branch.
test("a branch that PR reports ends the run also where it started from a PR", async ({
  startPr,
  finish,
  run,
  outline,
}) => {
  await finish(await startPr({ pr }), { branch: "newsletter" });
  await expect.poll(() => run()?.summary).toMatchObject({ pr: null, branch: "newsletter" });
  expect(outline()).toEqual(["PR: finished"]);
});

test("a PR that is set by hand starts Merge", async ({ paseo, workspaceId, startPr, run, outline }) => {
  await startPr({ pr: `${pulls}/8` });
  const result = { workspaceId, stage: "pr", field: "pr", value: pr } as const;
  expect(await paseo.plugin.call(setResultRpc, result)).toEqual({ refused: null });
  expect(suffixOf(await paseo.waitForAgent("Merge"))).toBe(storedPrompt("merge"));
  expect(outline()).toEqual(["PR: finished", "Merge: running"]);
  expect(run()?.settable).toMatchObject({ stage: "merge" });
});

test("Merge is not started from the beginning, until a stage hands on a branch", async ({
  paseo,
  workspaceId,
  finish,
  stage,
}) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  expect(stage("Merge")).toEqual({ name: "Merge", state: "not started", agents: [] });
  await finish(await paseo.waitForAgent("Refine"), { briefing: `${issues}/1` });
  await finish(await paseo.waitForAgent("Spec"), { spec: `${issues}/2` });
  await finish(await paseo.waitForAgent("Trim"), { spec: `${issues}/2` });
  const tickets = [{ reference: `${issues}/3`, title: "Visitors sign up" }];
  await finish(await paseo.waitForAgent("Tickets"), { tickets });
  const implement = await paseo.waitForAgent("Implement");
  expect(stage("Merge")).toMatchObject({ state: "not started" });
  await finish(implement, { branch: "newsletter" });
  expect(stage("Merge")).toBeUndefined();
});

const ENDINGS = [
  { ending: "shipped", name: "Shipped" },
  { ending: "unverified", name: "Merged, rollout not verified" },
  { ending: "failed", name: "Merged, rollout failed" },
  { ending: "closed", name: "PR closed" },
] as const;

for (const { ending, name } of ENDINGS) {
  // Without a question round, as after a merge before Merge started.
  test(`Merge reports "${ending}", which ends the run`, async ({ paseo, merge, finish, run, outline, standing }) => {
    const other = ending === "closed" ? "shipped" : "closed";
    expect(run()?.summary).toBeNull();
    await finish(merge, { ending });
    await expect.poll(() => run()?.summary).toMatchObject({ pr, branch: null, ending });
    expect(outline()).toEqual(["PR: finished", "Merge: finished"]);
    expect(standing()).toMatchObject({ stage: "Merge", state: "finished", ending });
    await expect.poll(() => titles(paseo)).toEqual([name]);
    expect(paseo.agents.at(-1)).toBe(merge);
    expect(await report(merge, { ending: other })).toEqual({
      isError: true,
      text: expect.stringContaining(`this stage already reported ${ending} and the run has moved on.`),
    });
  });
}

test("a Merge agent that fails is told apart from a rollout that failed, and leaves the run open", async ({
  paseo,
  merge,
  run,
  outline,
  standing,
}) => {
  merge.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  await expect.poll(() => titles(paseo)).toEqual(["Merge failed"]);
  expect(outline()).toEqual(["PR: finished", "Merge: failed"]);
  expect(standing()).toMatchObject({ stage: "Merge", state: "failed" });
  expect(standing()).not.toHaveProperty("ending");
  expect(run()?.summary).toBeNull();
});

for (const { ending, name } of ENDINGS) {
  test(`Merge is set by hand to "${name}", which ends the run`, async ({
    paseo,
    merge,
    run,
    stage,
    outline,
    standing,
    setByHand,
  }) => {
    const child = await merge.createChild({ title: "Fix", ...implementer });
    await merge.callTool("deliverer_ask", { questions: [question] });
    expect(run()?.settable).toEqual({ stage: "merge", working: ["Merge", "Fix"], tickets: [] });
    expect(await setByHand("merge", ending)).toBeNull();
    await expect.poll(() => run()?.summary).toMatchObject({ pr, branch: null, ending });
    expect([merge.isInTurn, child.isInTurn]).toEqual([false, false]);
    expect(stage("Merge")).toMatchObject({ setByHand: true, agents: [{ setByHand: true, round: null }] });
    expect(outline()).toEqual(["PR: finished", "Merge: finished"]);
    expect(standing()).toMatchObject({ state: "finished", ending, questions: 0 });
    expect(run()).not.toHaveProperty("settable");
    await expect.poll(() => titles(paseo)).toContain(name);
    expect(paseo.agents.filter(({ created }) => created.title === "Merge")).toEqual([merge]);
  });
}

test("Merge of a stopped run is set by hand, which ends the run", async ({
  paseo,
  workspaceId,
  merge,
  run,
  standing,
  setByHand,
}) => {
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => merge.isInTurn).toBe(false);
  expect(await setByHand("merge", "closed")).toBeNull();
  await expect.poll(() => run()?.summary).toMatchObject({ ending: "closed" });
  expect(run()).not.toHaveProperty("stopped");
  expect(standing()).toMatchObject({ state: "finished", ending: "closed" });
});

test("Merge is set by hand to one of its endings and nothing else", async ({ merge, run, setByHand }) => {
  expect(await setByHand("merge", "pr", pr)).toBe("This stage has no such result.");
  expect(await setByHand("pr", "shipped")).toBe("This stage has no such result.");
  expect(run()?.summary).toBeNull();
  expect(merge.isInTurn).toBe(true);
});

test("Merge reports one of the four endings and nothing else", async ({ merge }) => {
  expect(merge.describeInput("deliverer_report")).toEqual(["ending"]);
  for (const value of [{}, { ending: "merged" }, { ending: "reverted" }, { pr }]) {
    expect(await report(merge, value)).toMatchObject({ isError: true });
  }
});

test("Merge's report waits for the run's branch, its questions and, once, for uncommitted files", async ({
  paseo,
  workspaceId,
  merge,
}) => {
  const { directory } = paseo.workspace(workspaceId);
  const refused = (why: string) => ({ isError: true, text: expect.stringContaining(why) });
  git(directory, "switch", "--quiet", "--create", "letters");
  expect(await report(merge, { ending: "shipped" })).toEqual(refused("this worktree is on letters"));
  git(directory, "switch", "--quiet", "newsletter");
  await merge.callTool("deliverer_ask", { questions: [question] });
  expect(await report(merge, { ending: "shipped" })).toEqual(refused("the user has not answered 1 of your questions."));
  await merge.callTool("deliverer_ask", { questions: [] });
  write(directory, "notes.txt");
  expect(await report(merge, { ending: "shipped" })).toEqual(refused("these files are not committed: notes.txt."));
  expect(await report(merge, { ending: "shipped" })).toEqual(ACCEPTED);
});

test("news of a merge while Merge's round is open lets it close the round and report", async ({
  merge,
  finish,
  run,
  stage,
}) => {
  await merge.callTool("deliverer_ask", { questions: [question] });
  merge.endTurn();
  await expect.poll(() => stage("Merge")?.state).toBe("waiting");
  merge.startTurn();
  await merge.callTool("deliverer_ask", { questions: [] });
  expect(stage("Merge")).toMatchObject({ state: "running", agents: [{ round: null }] });
  await finish(merge, { ending: "shipped" });
  await expect.poll(() => run()?.summary).toMatchObject({ pr });
});

// Paseo counts a watch as background work. The reminder comes once, as to every agent that ends its turn like that.
const watchPr = async (merge: Agent) => {
  merge.waitFor({ commands: 1 });
  merge.endTurn();
  await expect.poll(() => merge.messages).toHaveLength(1);
  merge.startTurn();
  merge.endTurn();
};

test("a Merge agent that watches its PR is running and calls nobody", async ({ paseo, merge, stage }) => {
  await watchPr(merge);
  await aWhile();
  expect(stage("Merge")?.state).toBe("running");
  expect(paseo.notifications).toEqual([]);
});

test("after a stop, Continue wakes a Merge agent that was waiting for its watch", async ({
  paseo,
  workspaceId,
  merge,
  stage,
}) => {
  await watchPr(merge);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => stage("Merge")?.state).toBe("stopped");
  merge.waitFor({});
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect
    .poll(() => merge.messages.slice(1).map(({ text }) => text))
    .toEqual([expect.stringMatching(/^The user stopped this run and has now continued it\./)]);
  expect(stage("Merge")?.state).toBe("running");
});

const UNFINISHED = "This run has not finished Ship: its PR may not be merged, or its rollout not verified.";

test("archiving the run's workspace warns from Merge's start to its end, also in a stopped run", async ({
  paseo,
  workspaceId,
  startPr,
  finish,
  run,
}) => {
  const warnings = async () => {
    const { warnings: all = [] } = await paseo.archiveWorkspace(workspaceId);
    // Paseo's own.
    return all.filter(({ code }) => code !== "agents.running").map(({ message }) => message);
  };
  const prAgent = await startPr({ pr });
  expect(await warnings()).toEqual([]);
  await finish(prAgent, { pr });
  const merge = await paseo.waitForAgent("Merge");
  expect(await warnings()).toEqual([UNFINISHED]);

  const { id } = merge.createWorkspace("no-double-sign-up");
  const child = await merge.createChild({ title: "Fix", ...implementer, workspaceId: id });
  expect(await warnings()).toEqual([
    "1 implementer of this run is still working in a workspace of its own and will be stopped.",
    UNFINISHED,
  ]);
  child.endTurn();
  await expect.poll(warnings).toEqual([UNFINISHED]);

  // Paseo then counts no agent, so nothing else holds an archive back.
  merge.endTurn();
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => run()?.stopped).toEqual({ notStopped: [] });
  expect(await paseo.archiveWorkspace(workspaceId)).toMatchObject({ archivedAt: null, error: UNFINISHED });

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => run()?.stopped).toBeUndefined();
  await finish(merge, { ending: "shipped" });
  await expect.poll(() => run()?.summary).toMatchObject({ pr });
  expect(await paseo.archiveWorkspace(workspaceId)).toMatchObject({ archivedAt: expect.any(String), error: null });
});

test("archiving the workspace of a run that ended at a branch warns of nothing", async ({
  paseo,
  workspaceId,
  startPr,
  finish,
  run,
}) => {
  await finish(await startPr({ branch: "newsletter" }), { branch: "newsletter" });
  await expect.poll(() => run()?.summary).toMatchObject({ branch: "newsletter" });
  expect(await paseo.archiveWorkspace(workspaceId)).toMatchObject({ archivedAt: expect.any(String), error: null });
});

// The report of PR counts, and what follows from it waits.
test("a run that was stopped after PR's report goes on to Merge once it is continued", async ({
  paseo,
  workspaceId,
  startPr,
  outline,
}) => {
  const prAgent = await startPr({ pr });
  expect(await report(prAgent, { pr })).toEqual(ACCEPTED);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await aWhile();
  expect(outline()).toEqual(["PR: finished", "Merge: not started"]);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.waitForAgent("Merge");
});

test("Merge starts again from a corrected PR and spec with the human's answers, and the summary has the correction", async ({
  paseo,
  merge,
  finish,
  run,
  stage,
}) => {
  await merge.callTool("deliverer_ask", { questions: [question] });
  const roundId = stage("Merge")?.agents[0]?.round?.id ?? "";
  const answers = [{ picks: ["Nobody, merge it"], text: "" }];
  await paseo.plugin.call(saveAnswersRpc, { agentId: merge.id, roundId, answers });
  await paseo.plugin.call(sendAnswersRpc, { agentId: merge.id, roundId });
  const references = [
    { id: "pr", label: "PR from the run's branch", value: pr },
    { id: "spec", label: "Spec", value: spec },
  ];
  expect(stage("Merge")?.agents).toMatchObject([
    { startedWith: `${pr}\n${spec}`, retry: { questions: 0, answers: 1, references } },
  ]);
  const corrections = [
    { id: "pr", value: `${pulls}/12` },
    { id: "spec", value: `${issues}/2` },
  ];
  expect(await paseo.plugin.call(retryRpc, { agentId: merge.id, withAnswers: true, corrections })).toEqual({
    refused: null,
  });
  await expect.poll(() => paseo.agents.at(-1)).not.toBe(merge);
  const fresh = await paseo.waitForAgent("Merge");
  expect(fresh.created.prompt).toContain(`PR handed on ${pulls}/12, ready for review and with green checks.`);
  expect(fresh.created.prompt).toContain(`The spec is ${issues}/2. Read both`);
  expect(fresh.created.prompt).toContain(
    "The user already answered these questions, in this order. A later answer replaces an earlier one to the same question. Do not ask them again:\n\n**Who should review?**\nRolled out means a release\n\nAnswer: Nobody, merge it",
  );
  await finish(fresh, { ending: "shipped" });
  await expect.poll(() => run()?.summary).toMatchObject({ pr: `${pulls}/12`, spec: `${issues}/2` });
});

// No other agent works after the last stage.
test("an answer that is changed after Merge's report is still Merge's to carry out", async ({
  paseo,
  merge,
  finish,
  stage,
}) => {
  await merge.callTool("deliverer_ask", { questions: [question] });
  const target = { agentId: merge.id, roundId: stage("Merge")?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: ["Nobody, merge it"], text: "" }] });
  await paseo.plugin.call(sendAnswersRpc, target);
  merge.startTurn();
  await finish(merge, { ending: "shipped" });
  const answer = { picks: [], text: "Dana" };
  expect(await paseo.plugin.call(changeAnswerRpc, { ...target, question: 0, answer })).toEqual({ refused: null });
  expect(merge.messages.at(-1)?.text).toContain("Rework what followed from it");
});
