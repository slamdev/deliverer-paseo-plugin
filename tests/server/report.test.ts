import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { changeAnswerRpc, sendAnswersRpc, saveAnswersRpc } from "../../shared/questions";
import { runSubscription, startRunRpc } from "../../shared/run";
import { human } from "./stand-in/accounts";
import type { Agent } from "./stand-in/agents";
import { commit, expect, git, suffixOf, test as base, write } from "./test";

const work = "Visitors leave their address to get the newsletter";
const briefing = ".scratch/newsletter/briefing.md";
const ACCEPTED = { text: "Accepted. The run moves on without you. End your turn." };

// The agent of a run's first stage, which has published and committed its briefing as a file.
const test = base.extend<{ directory: string; refine: Agent }>({
  directory: async ({ paseo, workspaceId }, use) => use(paseo.workspace(workspaceId).directory),
  refine: async ({ paseo, workspaceId, directory }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    const refine = await paseo.waitForAgent("Refine");
    commit(directory, briefing);
    await use(refine);
  },
});

// Time for an agent that must not start.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 50));

test("the report tool is described word for word", async ({ refine }) => {
  expect(refine.describe("deliverer_report")).toBe(
    "Report what your stage has produced, once it is published and committed. The run moves on at that moment.",
  );
});

test("Spec starts with the briefing, as in its stored prompt, once Refine has reported it and its turn has ended", async ({
  paseo,
  workspaceId,
  refine,
}) => {
  expect(await refine.callTool("deliverer_report", { briefing })).toEqual(ACCEPTED);
  await aWhile();
  expect(paseo.agents).toEqual([refine]);

  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.workspaceId).toBe(workspaceId);
  expect(spec.created).toMatchObject({
    background: true,
    labels: { "deliverer/run": workspaceId, "deliverer/stage": "spec" },
  });
  await expect(suffixOf(spec)).toMatchFileSnapshot("prompts/spec.txt");

  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect
    .poll(() => events.at(-1)?.run?.stages[1])
    .toMatchObject({ name: "Spec", agents: [{ id: spec.id, startedWith: briefing, created: true }] });
});

const report = (agent: Agent, value: string) => agent.callTool("deliverer_report", { briefing: value });

// An update of the plugin can cut off a call that was already stored, and the agent then calls again.
test("the same report again is accepted without effect", async ({ paseo, refine }) => {
  await report(refine, briefing);
  await paseo.reloadPlugin();
  expect(await report(refine, briefing)).toEqual({ text: "This was already accepted. End your turn." });
  refine.endTurn();
  await paseo.waitForAgent("Spec");

  refine.startTurn();
  expect(await report(refine, briefing)).toEqual({ text: "This was already accepted. End your turn." });
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toHaveLength(2);
});

test("a different second report is refused", async ({ paseo, refine }) => {
  await report(refine, briefing);
  expect(await report(refine, "https://github.com/slamdev/newsletter/issues/7")).toEqual({
    isError: true,
    text: `Not accepted: this stage already reported ${briefing} and the run has moved on. Tell the user what changed. They can pass it on to the next stage or retry that stage.`,
  });
  refine.endTurn();
  expect((await paseo.waitForAgent("Spec")).created.prompt).toContain(`\n\n${briefing}\n\n`);
});

test("a report is refused while questions are open", async ({ paseo, refine }) => {
  const question = { body: "By mail?", recommended: "Yes" };
  const questions = [
    { title: "How it is sent", ...question },
    { title: "How they leave", ...question },
  ];
  await refine.callTool("deliverer_ask", { questions });
  expect(await report(refine, briefing)).toEqual({
    isError: true,
    text: "Not accepted: the user has not answered 2 of your questions. Wait for the answers, or close questions that no longer matter with an empty `deliverer_ask`, then report again.",
  });
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);

  await refine.callTool("deliverer_ask", { questions: [] });
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
});

// Paseo cancels a turn without waiting for a tool that still works.
test("a report whose turn was cancelled meanwhile moves the run on", async ({ paseo, refine }) => {
  const reported = report(refine, briefing);
  refine.endTurn({ kind: "canceled", reason: "Stopped" });
  expect(await reported).toEqual(ACCEPTED);
  await paseo.waitForAgent("Spec");
});

// The human goes on talking to it, which starts and ends more turns.
test("later turns of a finished agent start nothing", async ({ paseo, refine }) => {
  await report(refine, briefing);
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  expect(paseo.agents.map(({ created }) => created.title)).toEqual(["Refine", "Spec"]);
});

// Its artifact is handed on by then. What the change means for the later stages is up to the human.
test("an answer that is changed after the report reaches the agent and doesn't move the run", async ({
  paseo,
  workspaceId,
  refine,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const stages = () => events.at(-1)?.run?.stages;
  const question = { title: "How it is sent", body: "By mail?", recommended: "By mail" };
  await refine.callTool("deliverer_ask", { questions: [question] });
  const target = { agentId: refine.id, roundId: stages()?.[0]?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: ["By mail"], text: "" }] });
  await paseo.plugin.call(sendAnswersRpc, target);
  refine.startTurn();
  await report(refine, briefing);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  await expect.poll(() => stages()?.[1]?.agents[0]?.created).toBe(true);
  const later = stages()?.slice(1);

  const answer = { picks: [], text: "As a feed" };
  expect(await paseo.plugin.call(changeAnswerRpc, { ...target, question: 0, answer })).toEqual({ refused: null });
  expect(refine.messages.at(-1)?.text).toBe(`Answers to round 1 (changed)

**How it is sent**
As a feed

This replaces the earlier answer. You have reported already, so change no code because of it and start no agent that does. Correct what you published, and tell the user what to pass on to the agent that works now.`);
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine, spec]);
  expect(spec.messages).toEqual([]);
  expect(stages()?.slice(1)).toEqual(later);
  expect(stages()?.[0]?.agents[0]?.sentRounds[0]?.answers).toEqual([answer]);
});

const UNREAD = {
  isError: true,
  text: "Not accepted: a message waits for you. End your turn to receive it. Do what it asks, then report again.",
};

test("a report is refused while a changed answer waits for the agent's next turn", async ({
  paseo,
  workspaceId,
  refine,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await refine.callTool("deliverer_ask", { questions: [{ title: "How?", body: "By mail?", recommended: "By mail" }] });
  const target = { agentId: refine.id, roundId: events.at(-1)?.run?.stages[0]?.agents[0]?.round?.id ?? "" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: ["By mail"], text: "" }] });
  refine.endTurn();
  await paseo.plugin.call(sendAnswersRpc, target);
  refine.startTurn();
  const answer = { picks: [], text: "As a feed" };
  await paseo.plugin.call(changeAnswerRpc, { ...target, question: 0, answer });
  expect(await report(refine, briefing)).toEqual(UNREAD);
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  refine.startTurn();
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
});

test("a report is refused while a message of the human waits for the agent's next turn", async ({ refine }) => {
  await refine.queueUp("Say it in one sentence");
  expect(await report(refine, briefing)).toEqual(UNREAD);
  refine.endTurn();
  refine.startTurn(human);
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
});

// A turn that ends in an error after the report has done its work.
test("a failed turn after the report starts Spec too", async ({ paseo, refine }) => {
  await report(refine, briefing);
  refine.endTurn({ kind: "failed", error: { message: "You have hit your limit" } });
  await paseo.waitForAgent("Spec");
});

test("a turn without a report starts nothing", async ({ paseo, refine }) => {
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
});

test("each stage's agent reports its own fields only", async ({ paseo, refine }) => {
  expect(refine.describeInput("deliverer_report")).toEqual(["map", "workable", "briefing"]);
  expect(await refine.callTool("deliverer_report", { spec: briefing })).toMatchObject({ isError: true });
  await report(refine, briefing);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.describeInput("deliverer_report")).toEqual(["spec", "title"]);
});

// The human has named the workspace, and Spec's agent is at work.
const withSpec = test.extend<{ spec: Agent; nameOf: () => string | undefined }>({
  nameOf: async ({ paseo, workspaceId }, use) => use(() => paseo.workspace(workspaceId).name),
  spec: async ({ paseo, workspaceId, refine }, use) => {
    paseo.workspace(workspaceId).name = "My newsletter";
    await report(refine, briefing);
    refine.endTurn();
    await use(await paseo.waitForAgent("Spec"));
  },
});
const title = "Visitors subscribe to the newsletter";

withSpec(
  "Spec's report renames the workspace to the title, also over a name that the human gave",
  async ({ spec, nameOf }) => {
    expect(await spec.callTool("deliverer_report", { spec: briefing, title: `  ${title}\n` })).toEqual(ACCEPTED);
    await expect.poll(nameOf).toBe(title);
  },
);

withSpec(
  "a report of Spec without a title is refused with what is missing, and renames nothing",
  async ({ paseo, spec, nameOf }) => {
    for (const without of [{}, { title: "" }, { title: " \n" }]) {
      expect(await spec.callTool("deliverer_report", { spec: briefing, ...without })).toEqual({
        isError: true,
        text: expect.stringContaining('"title"'),
      });
    }
    spec.endTurn();
    await aWhile();
    expect(nameOf()).toBe("My newsletter");
    expect(paseo.agents.at(-1)).toBe(spec);
  },
);

withSpec("a report of Spec that is refused for another reason renames nothing", async ({ spec, nameOf }) => {
  expect(await spec.callTool("deliverer_report", { spec: "docs/spec.md", title })).toMatchObject({ isError: true });
  await aWhile();
  expect(nameOf()).toBe("My newsletter");
});

withSpec(
  "the same report of Spec again leaves a name that the human gave in between",
  async ({ paseo, workspaceId, spec, nameOf }) => {
    await spec.callTool("deliverer_report", { spec: briefing, title });
    await expect.poll(nameOf).toBe(title);
    paseo.workspace(workspaceId).name = "Letters";
    await paseo.reloadPlugin();
    expect(await spec.callTool("deliverer_report", { spec: briefing, title })).toEqual({
      text: "This was already accepted. End your turn.",
    });
    await aWhile();
    expect(nameOf()).toBe("Letters");
  },
);

withSpec(
  "a second report of Spec with only another title is accepted without effect, and one with another spec is refused",
  async ({ paseo, spec, directory, nameOf }) => {
    const other = ".scratch/newsletter/spec.md";
    commit(directory, other);
    await spec.callTool("deliverer_report", { spec: briefing, title });
    await expect.poll(nameOf).toBe(title);
    expect(await spec.callTool("deliverer_report", { spec: briefing, title: "Subscribe to the newsletter" })).toEqual({
      text: "This was already accepted. End your turn.",
    });
    expect(await spec.callTool("deliverer_report", { spec: other, title })).toEqual({
      isError: true,
      text: expect.stringContaining(`this stage already reported ${briefing} and the run has moved on.`),
    });
    spec.endTurn();
    expect((await paseo.waitForAgent("Trim")).created.prompt).toContain(briefing);
    await aWhile();
    expect(nameOf()).toBe(title);
  },
);

withSpec("the report of a later stage leaves the name alone", async ({ paseo, workspaceId, spec, nameOf }) => {
  await spec.callTool("deliverer_report", { spec: briefing, title });
  await expect.poll(nameOf).toBe(title);
  spec.endTurn();
  const trim = await paseo.waitForAgent("Trim");
  paseo.workspace(workspaceId).name = "Letters";
  expect(await trim.callTool("deliverer_report", { spec: briefing })).toEqual(ACCEPTED);
  trim.endTurn();
  await paseo.waitForAgent("Tickets");
  await aWhile();
  expect(nameOf()).toBe("Letters");
});

withSpec("a rename that fails is logged, and the run goes on", async ({ paseo, spec, nameOf }) => {
  paseo.cannotRename = "The disk is full";
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(await spec.callTool("deliverer_report", { spec: briefing, title })).toEqual(ACCEPTED);
    spec.endTurn();
    await paseo.waitForAgent("Trim");
    await expect.poll(() => logged.mock.calls.flat().map(String).join()).toContain("The disk is full");
  } finally {
    logged.mockRestore();
  }
  expect(nameOf()).toBe("My newsletter");
});

withSpec("the run does not wait for the rename", async ({ paseo, spec, nameOf }) => {
  let rename = () => {};
  paseo.renameTakes = new Promise((resolve) => (rename = resolve));
  expect(await spec.callTool("deliverer_report", { spec: briefing, title })).toEqual(ACCEPTED);
  spec.endTurn();
  await paseo.waitForAgent("Trim");
  expect(nameOf()).toBe("My newsletter");
  rename();
  await expect.poll(nameOf).toBe(title);
});

// As Paseo 0.23.0 does it.
test("the stand-in for Paseo trims a title, and fails when the workspace is not found", async ({
  paseo,
  workspaceId,
}) => {
  expect(await paseo.api.workspaces.ref(workspaceId).setTitle(" Letters\n")).toEqual({ title: "Letters" });
  expect(paseo.workspace(workspaceId).name).toBe("Letters");
  await expect(paseo.api.workspaces.ref("wks_gone").setTitle("Letters")).rejects.toThrow("Workspace not found");
});

const refused = (why: string) => ({ isError: true, text: `Not accepted: ${why} Correct it and report again.` });

// Agents like to shorten a reference or to add to it.
for (const value of [
  "#12",
  "slamdev/newsletter#12",
  "12",
  "The briefing is ready",
  "https://github.com/slamdev/newsletter/issues/12 (the briefing)",
  "[The briefing](https://github.com/slamdev/newsletter/issues/12)",
  "/tmp/briefing.md",
  "../briefing.md",
  "",
]) {
  test(`"${value}" is no reference to a briefing`, async ({ refine }) => {
    expect(await report(refine, value)).toEqual(
      refused(`"${value}" is not the full web address of an issue or the path of a file from the repository root.`),
    );
  });
}

test("a report of a file that does not exist is refused, and can be put right", async ({ paseo, refine }) => {
  for (const value of ["docs/briefing.md", path.dirname(briefing)]) {
    expect(await report(refine, value)).toEqual(refused(`${value} does not exist in this worktree.`));
  }
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);

  refine.startTurn();
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
});

// The tracker can need a login that only the agent has.
test("the address of an issue is taken without a look at it", async ({ paseo, refine }) => {
  const issue = "https://gitlab.example.invalid/newsletter/-/issues/12";
  expect(await report(refine, issue)).toEqual(ACCEPTED);
  refine.endTurn();
  expect((await paseo.waitForAgent("Spec")).created.prompt).toContain(`\n\n${issue}\n\n`);
});

// The workspace can be a folder further down, and a path still begins at the root.
test("a file is looked for from the repository root", async ({ paseo, workspaceId, directory, refine }) => {
  commit(directory, "web/index.html");
  paseo.workspace(workspaceId).directory = path.join(directory, "web");
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
});

// The files may be the human's own, so the agent can go on without them.
test("uncommitted files refuse a report once, with their names", async ({ paseo, directory, refine }) => {
  commit(directory, "README.md");
  writeFileSync(path.join(directory, briefing), "Changed\n");
  git(directory, "mv", "README.md", "READ ME.md");
  write(directory, "docs/adrs/0001-mail.md");
  expect(await report(refine, briefing)).toEqual({
    isError: true,
    text: `Not accepted yet: these files are not committed: ${briefing}, READ ME.md, README.md, docs/. Commit those that this stage changed, then report again. Leave files that are not yours. The next report is accepted with them.`,
  });
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);

  await paseo.reloadPlugin();
  refine.startTurn();
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
});

// No agent has touched it, and none is to commit it.
test("Paseo's own copy of a private paseo.json refuses no report, but a changed or staged one does", async ({
  paseo,
  directory,
}) => {
  const run = paseo.addWorktree("wks_1", "sign-up");
  const copy = path.join(run.directory, "paseo.json");
  for (const file of [path.join(directory, "paseo.json"), copy]) writeFileSync(file, "{}\n");
  await paseo.plugin.call(startRunRpc, { workspaceId: run.id, work });
  const refine = await paseo.waitForAgent("Refine");
  const issue = "https://github.com/slamdev/newsletter/issues/7";
  expect(await report(refine, issue)).toEqual(ACCEPTED);
  refine.endTurn();
  const refusal = { isError: true, text: expect.stringContaining("not committed: paseo.json.") };

  git(run.directory, "add", "paseo.json");
  const spec = await paseo.waitForAgent("Spec");
  expect(await spec.callTool("deliverer_report", { spec: issue, title })).toEqual(refusal);
  git(run.directory, "reset", "--quiet");
  expect(await spec.callTool("deliverer_report", { spec: issue, title })).toEqual(ACCEPTED);
  spec.endTurn();

  writeFileSync(copy, '{ "worktree": {} }\n');
  const trim = await paseo.waitForAgent("Trim");
  expect(await trim.callTool("deliverer_report", { spec: issue })).toEqual(refusal);
});

// The next stage finds the work only on the run's branch, which is the one of the first report.
test("a report from another branch is refused", async ({ paseo, directory, refine }) => {
  await report(refine, briefing);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  const reportSpec = () => spec.callTool("deliverer_report", { spec: briefing, title });
  const refusal = (where: string) => ({
    isError: true,
    text: `Not accepted: this worktree is on ${where}, but the run's branch is newsletter. Another agent may be using it. Switch it back without losing anyone's changes, then report again.`,
  });

  git(directory, "checkout", "--quiet", "-b", "experiment");
  expect(await reportSpec()).toEqual(refusal("experiment"));
  git(directory, "checkout", "--quiet", "--detach");
  expect(await reportSpec()).toEqual(refusal("no branch"));
  git(directory, "checkout", "--quiet", "newsletter");
  expect(await reportSpec()).toEqual(ACCEPTED);
});

// Somebody can switch the checkout while the first stage works.
test("the run's branch is the one that it was started on", async ({ paseo, directory, refine }) => {
  for (const branch of ["main", "experiment"]) {
    git(directory, "checkout", "--quiet", "-b", branch);
    expect(await report(refine, briefing)).toEqual({
      isError: true,
      text: `Not accepted: this worktree is on ${branch}, but the run's branch is newsletter. Another agent may be using it. Switch it back without losing anyone's changes, then report again.`,
    });
  }
  git(directory, "checkout", "--quiet", "newsletter");
  // Paseo names the branch of a new worktree after its first prompt.
  git(directory, "branch", "--move", "sign-up-for-news");
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
  refine.endTurn();
  await paseo.waitForAgent("Spec");
});

// Git then has no history of names, for example in the worktree of a bare repository.
test("a first report from a renamed branch without a history is accepted, but not from the default branch", async ({
  directory,
  refine,
}) => {
  rmSync(path.join(directory, ".git/logs"), { recursive: true });
  git(directory, "config", "core.logAllRefUpdates", "false");
  git(directory, "branch", "--move", "main");
  expect(await report(refine, briefing)).toMatchObject({ isError: true });
  git(directory, "branch", "--move", "sign-up-for-news");
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
});

test("a first report without a branch is refused", async ({ directory, refine }) => {
  git(directory, "checkout", "--quiet", "--detach");
  expect(await report(refine, briefing)).toEqual({
    isError: true,
    text: "Not accepted: this worktree is on no branch, but the run's branch is newsletter. Another agent may be using it. Switch it back without losing anyone's changes, then report again.",
  });
});

// Paseo renames a new worktree's placeholder branch, and a human can rename one too.
test("a branch that was only renamed is still the run's", async ({ paseo, directory, refine }) => {
  git(directory, "branch", "-m", "sign-up");
  await report(refine, briefing);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  const reportSpec = () => spec.callTool("deliverer_report", { spec: briefing, title });

  git(directory, "branch", "-m", "newsletter");
  git(directory, "branch", "-m", "weekly-newsletter");
  git(directory, "checkout", "--quiet", "-b", "experiment");
  expect(await reportSpec()).toMatchObject({ isError: true });
  git(directory, "checkout", "--quiet", "weekly-newsletter");
  expect(await reportSpec()).toEqual(ACCEPTED);
});
