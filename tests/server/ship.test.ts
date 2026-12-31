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

const question = { title: "Who should review?", body: "The checks are green", recommended: "Nobody, merge it" };

const implementer = { provider: "fake/small", settings: { modeId: "default", thinkingOptionId: "high" } };

const report = (agent: Agent, value: object) => agent.callTool("deliverer_report", value);

const test = base.extend<{
  finish: (agent: Agent, value: object) => Promise<void>;
  // The agent of PR, in a run whose code is this.
  startPr: (code: object) => Promise<Agent>;
  merge: Agent;
  rollout: Agent;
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
        rollout: { ...fake, model: "small" },
        implementer: { ...fake, model: "small", thinking: "high", mode: "default" },
      });
      commit(paseo.workspace(workspaceId).directory, spec);
      await paseo.plugin.call(startRunRpc, { workspaceId, work });
      await finish(await paseo.waitForAgent("Refine"), { briefing: `${issues}/1` });
      await finish(await paseo.waitForAgent("Spec"), { spec, title: "Visitors get the newsletter" });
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
  rollout: async ({ paseo, merge, finish }, use) => {
    await finish(merge, { merged: true });
    await use(await paseo.waitForAgent("Rollout"));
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

test("Rollout starts with the PR and the spec once Merge has merged, as in its stored prompt", async ({
  paseo,
  rollout,
  run,
  outline,
  standing,
}) => {
  await expect(suffixOf(rollout)).toMatchFileSnapshot("prompts/rollout.txt");
  expect(rollout.created.config).toEqual({ provider: "fake/small", modeId: "auto" });
  expect(outline()).toEqual(["PR: finished", "Merge: finished", "Rollout: running"]);
  expect(standing()).toMatchObject({ stage: "Rollout", state: "running" });
  expect(run()?.summary).toBeNull();
  await aWhile();
  expect(paseo.notifications).toEqual([]);
});

test("a branch that PR reports ends the run, which no longer shows Merge and Rollout then", async ({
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
  expect(outline()).toEqual(["PR: finished", "Merge: running", "Rollout: not started"]);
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
  expect(outline()).toEqual(["PR: finished", "Merge: running", "Rollout: not started"]);
  expect(run()?.settable).toMatchObject({ stage: "merge" });
});

test("Merge and Rollout are not started from the beginning, until a stage hands on a branch", async ({
  paseo,
  workspaceId,
  finish,
  stage,
}) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  for (const name of ["Merge", "Rollout"]) {
    expect(stage(name)).toEqual({ name, state: "not started", agents: [] });
  }
  await finish(await paseo.waitForAgent("Refine"), { briefing: `${issues}/1` });
  await finish(await paseo.waitForAgent("Spec"), { spec: `${issues}/2`, title: "Visitors get the newsletter" });
  await finish(await paseo.waitForAgent("Trim"), { spec: `${issues}/2` });
  const tickets = [{ reference: `${issues}/3`, title: "Visitors sign up" }];
  await finish(await paseo.waitForAgent("Tickets"), { tickets });
  const implement = await paseo.waitForAgent("Implement");
  for (const name of ["Merge", "Rollout"]) expect(stage(name)).toMatchObject({ state: "not started" });
  await finish(implement, { branch: "newsletter" });
  for (const name of ["Merge", "Rollout"]) expect(stage(name)).toBeUndefined();
});

const alreadyReported = (what: string) => ({
  isError: true,
  text: expect.stringContaining(`this stage already reported ${what} and the run has moved on.`),
});

const ENDINGS = [
  { ending: "shipped", name: "Shipped", other: "failed" },
  { ending: "unverified", name: "Merged, rollout not verified", other: "shipped" },
  { ending: "failed", name: "Merged, rollout failed", other: "shipped" },
] as const;

for (const { ending, name, other } of ENDINGS) {
  test(`Rollout reports "${ending}", which ends the run`, async ({
    paseo,
    rollout,
    finish,
    run,
    outline,
    standing,
  }) => {
    await finish(rollout, { ending });
    await expect.poll(() => run()?.summary).toMatchObject({ pr, branch: null, ending });
    expect(outline()).toEqual(["PR: finished", "Merge: finished", "Rollout: finished"]);
    expect(standing()).toMatchObject({ stage: "Rollout", state: "finished", ending });
    await expect.poll(() => titles(paseo)).toEqual([name]);
    expect(paseo.agents.at(-1)).toBe(rollout);
    expect(await report(rollout, { ending: other })).toEqual(alreadyReported(ending));
  });
}

test("Merge reports that the PR was closed, which ends the run without Rollout", async ({
  paseo,
  merge,
  finish,
  run,
  outline,
  standing,
}) => {
  expect(outline()).toEqual(["PR: finished", "Merge: running", "Rollout: not started"]);
  await finish(merge, { ending: "closed" });
  await expect.poll(() => run()?.summary).toMatchObject({ pr, branch: null, ending: "closed" });
  expect(outline()).toEqual(["PR: finished", "Merge: finished"]);
  expect(standing()).toMatchObject({ stage: "Merge", state: "finished", ending: "closed" });
  await expect.poll(() => titles(paseo)).toEqual(["PR closed"]);
  expect(paseo.agents.at(-1)).toBe(merge);
  expect(await report(merge, { merged: true })).toEqual(alreadyReported("closed"));
});

test("a second report of Merge is refused after it reported the merge", async ({ merge, rollout, run }) => {
  expect(await report(merge, { ending: "closed" })).toEqual(alreadyReported("merged"));
  expect(rollout.isInTurn).toBe(true);
  expect(run()?.summary).toBeNull();
});

test("a Rollout agent that fails is told apart from a rollout that failed, and leaves the run open", async ({
  paseo,
  rollout,
  run,
  outline,
  standing,
}) => {
  rollout.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  await expect.poll(() => titles(paseo)).toEqual(["Rollout failed"]);
  expect(outline()).toEqual(["PR: finished", "Merge: finished", "Rollout: failed"]);
  expect(standing()).toMatchObject({ stage: "Rollout", state: "failed" });
  expect(standing()).not.toHaveProperty("ending");
  expect(run()?.summary).toBeNull();
});

test("Merge is set by hand to merged, which starts Rollout", async ({
  paseo,
  merge,
  run,
  stage,
  outline,
  setByHand,
}) => {
  const child = await merge.createChild({ title: "Fix", ...implementer });
  await merge.callTool("deliverer_ask", { questions: [question] });
  expect(run()?.settable).toEqual({ stage: "merge", working: ["Merge", "Fix"], tickets: [] });
  expect(await setByHand("merge", "merged")).toBeNull();
  expect(suffixOf(await paseo.waitForAgent("Rollout"))).toBe(storedPrompt("rollout"));
  expect([merge.isInTurn, child.isInTurn]).toEqual([false, false]);
  expect(stage("Merge")).toMatchObject({ setByHand: true, agents: [{ setByHand: true, round: null }] });
  expect(outline()).toEqual(["PR: finished", "Merge: finished", "Rollout: running"]);
  expect(run()).toMatchObject({ summary: null, settable: { stage: "rollout", working: ["Rollout"] } });
});

test("Merge is set by hand to PR closed, which ends the run", async ({
  paseo,
  merge,
  run,
  outline,
  standing,
  setByHand,
}) => {
  await merge.callTool("deliverer_ask", { questions: [question] });
  expect(await setByHand("merge", "closed")).toBeNull();
  await expect.poll(() => run()?.summary).toMatchObject({ pr, branch: null, ending: "closed" });
  expect(outline()).toEqual(["PR: finished", "Merge: finished"]);
  expect(standing()).toMatchObject({ state: "finished", ending: "closed", questions: 0 });
  expect(run()).not.toHaveProperty("settable");
  await expect.poll(() => titles(paseo)).toContain("PR closed");
  expect(paseo.agents.at(-1)).toBe(merge);
});

for (const { ending, name } of ENDINGS) {
  test(`Rollout is set by hand to "${name}", which ends the run`, async ({
    paseo,
    rollout,
    run,
    stage,
    outline,
    standing,
    setByHand,
  }) => {
    await rollout.callTool("deliverer_ask", { questions: [question] });
    expect(await setByHand("rollout", ending)).toBeNull();
    await expect.poll(() => run()?.summary).toMatchObject({ pr, branch: null, ending });
    expect(rollout.isInTurn).toBe(false);
    expect(stage("Rollout")).toMatchObject({ setByHand: true, agents: [{ setByHand: true, round: null }] });
    expect(outline()).toEqual(["PR: finished", "Merge: finished", "Rollout: finished"]);
    expect(standing()).toMatchObject({ state: "finished", ending, questions: 0 });
    expect(run()).not.toHaveProperty("settable");
    await expect.poll(() => titles(paseo)).toContain(name);
    expect(paseo.agents.at(-1)).toBe(rollout);
  });
}

test("Merge and Rollout of a stopped run are set by hand, and the run goes on and ends", async ({
  paseo,
  workspaceId,
  merge,
  run,
  standing,
  setByHand,
}) => {
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => merge.isInTurn).toBe(false);
  expect(await setByHand("merge", "merged")).toBeNull();
  const rollout = await paseo.waitForAgent("Rollout");
  expect(run()).not.toHaveProperty("stopped");
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => rollout.isInTurn).toBe(false);
  expect(await setByHand("rollout", "unverified")).toBeNull();
  await expect.poll(() => run()?.summary).toMatchObject({ ending: "unverified" });
  expect(run()).not.toHaveProperty("stopped");
  expect(standing()).toMatchObject({ state: "finished", ending: "unverified" });
});

test("Merge and Rollout are set by hand to their own results and nothing else", async ({
  paseo,
  merge,
  run,
  setByHand,
}) => {
  const refused = "This stage has no such result.";
  expect(await setByHand("merge", "pr", pr)).toBe(refused);
  for (const { ending } of ENDINGS) expect(await setByHand("merge", ending)).toBe(refused);
  expect(await setByHand("pr", "merged")).toBe(refused);
  expect(merge.isInTurn).toBe(true);
  await setByHand("merge", "merged");
  const rollout = await paseo.waitForAgent("Rollout");
  for (const field of ["merged", "closed"] as const) expect(await setByHand("rollout", field)).toBe(refused);
  expect(rollout.isInTurn).toBe(true);
  expect(run()?.summary).toBeNull();
});

test("Merge reports the merge or that the PR was closed, and nothing else", async ({ merge }) => {
  expect(merge.describeInput("deliverer_report")).toEqual(["merged", "ending"]);
  const notOne = "Give `merged`, or `ending` where the PR was closed without a merge, and not both.";
  for (const value of [{}, { merged: true, ending: "closed" }]) {
    expect(await report(merge, value)).toEqual({ isError: true, text: expect.stringContaining(notOne) });
  }
  for (const value of [{ merged: false }, { ending: "shipped" }, { ending: "failed" }, { pr }]) {
    expect(await report(merge, value)).toMatchObject({ isError: true });
  }
});

test("Rollout reports one of its three endings and nothing else", async ({ rollout }) => {
  expect(rollout.describeInput("deliverer_report")).toEqual(["ending"]);
  for (const value of [{}, { ending: "closed" }, { ending: "reverted" }, { merged: true }]) {
    expect(await report(rollout, value)).toMatchObject({ isError: true });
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
  expect(await report(merge, { merged: true })).toEqual(refused("this worktree is on letters"));
  git(directory, "switch", "--quiet", "newsletter");
  await merge.callTool("deliverer_ask", { questions: [question] });
  expect(await report(merge, { merged: true })).toEqual(refused("the user has not answered 1 of your questions."));
  await merge.callTool("deliverer_ask", { questions: [] });
  write(directory, "notes.txt");
  expect(await report(merge, { merged: true })).toEqual(refused("these files are not committed: notes.txt."));
  expect(await report(merge, { merged: true })).toEqual(ACCEPTED);
});

test("news of a merge while Merge's round is open lets it close the round and report", async ({
  paseo,
  merge,
  finish,
  stage,
}) => {
  await merge.callTool("deliverer_ask", { questions: [question] });
  merge.endTurn();
  await expect.poll(() => stage("Merge")?.state).toBe("waiting");
  merge.startTurn();
  await merge.callTool("deliverer_ask", { questions: [] });
  expect(stage("Merge")).toMatchObject({ state: "running", agents: [{ round: null }] });
  await finish(merge, { merged: true });
  await paseo.waitForAgent("Rollout");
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

test("archiving the run's workspace warns from Merge's start to the run's end, also in a stopped run", async ({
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
  await expect.poll(() => merge.messages.at(-1)?.text).toMatch(/^The user stopped this run/);
  merge.startTurn();
  expect(await report(merge, { merged: true })).toEqual(ACCEPTED);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await aWhile();
  expect(paseo.agents.map(({ created }) => created.title)).not.toContain("Rollout");
  expect(await warnings()).toEqual([UNFINISHED]);

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  const rollout = await paseo.waitForAgent("Rollout");
  expect(await warnings()).toEqual([UNFINISHED]);
  await finish(rollout, { ending: "shipped" });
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
  expect(outline()).toEqual(["PR: finished", "Merge: not started", "Rollout: not started"]);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.waitForAgent("Merge");
});

test("a run that was stopped after Merge's report goes on to Rollout once it is continued", async ({
  paseo,
  workspaceId,
  merge,
  outline,
  standing,
}) => {
  expect(await report(merge, { merged: true })).toEqual(ACCEPTED);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await aWhile();
  expect(outline()).toEqual(["PR: finished", "Merge: finished", "Rollout: not started"]);
  expect(standing()).toMatchObject({ stage: "Merge", state: "stopped" });
  expect(paseo.agents.at(-1)).toBe(merge);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.waitForAgent("Rollout");
});

test("a Rollout agent that was stopped at work goes on after Continue", async ({
  paseo,
  workspaceId,
  rollout,
  stage,
}) => {
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => stage("Rollout")?.state).toBe("stopped");
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect
    .poll(() => rollout.messages.map(({ text }) => text))
    .toEqual([expect.stringMatching(/^The user stopped this run and has now continued it\./)]);
  expect(stage("Rollout")?.state).toBe("running");
});

test("Merge starts again from a corrected PR and spec with the human's answers, and Rollout gets the correction", async ({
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
    "The user already answered these questions, in this order. A later answer replaces an earlier one to the same question. Do not ask them again:\n\n**Who should review?**\nThe checks are green\n\nAnswer: Nobody, merge it",
  );
  await finish(fresh, { merged: true });
  const rollout = await paseo.waitForAgent("Rollout");
  expect(stage("Rollout")?.agents).toMatchObject([{ startedWith: `${pulls}/12\n${issues}/2` }]);
  await finish(rollout, { ending: "shipped" });
  await expect.poll(() => run()?.summary).toMatchObject({ pr: `${pulls}/12`, spec: `${issues}/2` });
});

test("Rollout starts again from a corrected PR and spec, and the summary has the correction", async ({
  paseo,
  rollout,
  finish,
  run,
  stage,
}) => {
  const references = [
    { id: "pr", label: "PR from the run's branch", value: pr },
    { id: "spec", label: "Spec", value: spec },
  ];
  expect(stage("Rollout")?.agents).toMatchObject([
    { startedWith: `${pr}\n${spec}`, retry: { questions: 0, answers: 0, references } },
  ]);
  const corrections = [
    { id: "pr", value: `${pulls}/12` },
    { id: "spec", value: `${issues}/2` },
  ];
  expect(await paseo.plugin.call(retryRpc, { agentId: rollout.id, withAnswers: false, corrections })).toEqual({
    refused: null,
  });
  await expect.poll(() => paseo.agents.at(-1)).not.toBe(rollout);
  const fresh = await paseo.waitForAgent("Rollout");
  const corrected = storedPrompt("rollout").replaceAll(pr, `${pulls}/12`).replaceAll(spec, `${issues}/2`);
  expect(suffixOf(fresh)).toContain(corrected.slice(corrected.indexOf("## Your task")));
  await finish(fresh, { ending: "failed" });
  await expect.poll(() => run()?.summary).toMatchObject({ pr: `${pulls}/12`, spec: `${issues}/2`, ending: "failed" });
});

// The one after the merge is Rollout's to look at, and after a closed PR no other agent works.
test.for([
  [{ merged: true }, "tell the user what to pass on to the agent that works now"],
  [{ ending: "closed" }, "Rework what followed from it"],
] as const)(
  "an answer that is changed after Merge reported %j",
  async ([value, words], { paseo, merge, finish, stage }) => {
    await merge.callTool("deliverer_ask", { questions: [question] });
    const target = { agentId: merge.id, roundId: stage("Merge")?.agents[0]?.round?.id ?? "" };
    await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: ["Nobody, merge it"], text: "" }] });
    await paseo.plugin.call(sendAnswersRpc, target);
    merge.startTurn();
    await finish(merge, value);
    const answer = { picks: [], text: "Dana" };
    expect(await paseo.plugin.call(changeAnswerRpc, { ...target, question: 0, answer })).toEqual({ refused: null });
    expect(merge.messages.at(-1)?.text).toContain(words);
  },
);
