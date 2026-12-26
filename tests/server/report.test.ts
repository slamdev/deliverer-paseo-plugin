import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { changeAnswerRpc, sendAnswersRpc, saveAnswersRpc } from "../../shared/questions";
import { runSubscription, startRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import { expect, git, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const briefing = ".scratch/newsletter/briefing.md";
const ACCEPTED = { text: "Accepted. The run moves on without you. End your turn." };

// The agent of a run's first stage, which has published and committed its briefing as a file.
const test = base.extend<{ directory: string; refine: Agent }>({
  directory: async ({ paseo, workspaceId }, use) => use(paseo.workspace(workspaceId).directory),
  refine: async ({ paseo, workspaceId, directory }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
    const refine = await paseo.waitForAgent("Refine");
    write(directory, briefing);
    git(directory, "add", ".");
    git(directory, "commit", "--quiet", "--message", "Add the briefing");
    await use(refine);
  },
});

function write(directory: string, file: string): void {
  mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
  writeFileSync(path.join(directory, file), "Written by an agent\n");
}

// Time for an agent that must not start.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 50));

test("Spec starts with the briefing once Refine has reported it and its turn has ended", async ({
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
  // The file was made from the texts in the spec and the tried skill, not from the plugin's code.
  expect(spec.created.prompt).toBe(readFileSync(path.join(import.meta.dirname, "prompts/spec.txt"), "utf8"));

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
  await report(refine, briefing);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  await expect.poll(() => stages()?.[1]?.agents[0]?.created).toBe(true);
  const later = stages()?.slice(1);

  const answer = { picks: [], text: "As a feed" };
  expect(await paseo.plugin.call(changeAnswerRpc, { ...target, question: 0, answer })).toEqual({ refused: null });
  expect(refine.messages.at(-1)?.text).toContain("Answers to round 1 (changed)\n\n**How it is sent**\nAs a feed\n\n");
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine, spec]);
  expect(spec.messages).toEqual([]);
  expect(stages()?.slice(1)).toEqual(later);
  expect(stages()?.[0]?.agents[0]?.sentRounds[0]?.answers).toEqual([answer]);
});

// A turn that ends in an error after the report has done its work.
test("a failed turn after the report starts Spec too", async ({ paseo, refine }) => {
  await report(refine, briefing);
  refine.endTurn({ kind: "failed", error: { message: "You have hit your limit" } });
  await paseo.waitForAgent("Spec");
});

// The human can empty the settings while Refine works.
test("the Run tab says why Spec could not be started", async ({ paseo, workspaceId, refine }) => {
  await report(refine, briefing);
  paseo.settings = {};
  refine.endTurn();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const error = "The settings name no provider for this stage, or cannot be read.";
  await expect
    .poll(() => events.at(-1)?.run?.stages[1]?.agents)
    .toMatchObject([{ startedWith: briefing, created: false, error }]);
});

test("a turn without a report starts nothing", async ({ paseo, refine }) => {
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
});

test("each stage's agent reports its own fields only", async ({ paseo, refine }) => {
  expect(refine.describeInput("deliverer_report")).toEqual(["briefing"]);
  expect(await refine.callTool("deliverer_report", { spec: briefing })).toMatchObject({ isError: true });
  await report(refine, briefing);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.describeInput("deliverer_report")).toEqual(["spec"]);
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
  write(directory, "web/index.html");
  git(directory, "add", ".");
  git(directory, "commit", "--quiet", "--message", "Add the page");
  paseo.workspace(workspaceId).directory = path.join(directory, "web");
  expect(await report(refine, briefing)).toEqual(ACCEPTED);
});

// The files may be the human's own, so the agent can go on without them.
test("uncommitted files refuse a report once, with their names", async ({ paseo, directory, refine }) => {
  write(directory, "README.md");
  git(directory, "add", ".");
  git(directory, "commit", "--quiet", "--message", "Add the README");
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

// The next stage finds the work only on the run's branch, which is the one of the first report.
test("a report from another branch is refused", async ({ paseo, directory, refine }) => {
  await report(refine, briefing);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  const reportSpec = () => spec.callTool("deliverer_report", { spec: briefing });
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

test("a first report without a branch is refused", async ({ directory, refine }) => {
  git(directory, "checkout", "--quiet", "--detach");
  expect(await report(refine, briefing)).toEqual({
    isError: true,
    text: "Not accepted: this worktree is on no branch. Another agent may be using it. Switch it back without losing anyone's changes, then report again.",
  });
});

// Paseo renames a new worktree's placeholder branch, and a human can rename one too.
test("a branch that was only renamed is still the run's", async ({ paseo, directory, refine }) => {
  git(directory, "branch", "-m", "sign-up");
  await report(refine, briefing);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  const reportSpec = () => spec.callTool("deliverer_report", { spec: briefing });

  git(directory, "branch", "-m", "newsletter");
  git(directory, "branch", "-m", "weekly-newsletter");
  git(directory, "checkout", "--quiet", "-b", "experiment");
  expect(await reportSpec()).toMatchObject({ isError: true });
  git(directory, "checkout", "--quiet", "weekly-newsletter");
  expect(await reportSpec()).toEqual(ACCEPTED);
});
