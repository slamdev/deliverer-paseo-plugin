import { copyFileSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { saveAnswersRpc } from "../../shared/questions";
import { continueRunRpc, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import type { StageId } from "../../shared/stages";
import { triedSkills } from "../../server/skills";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { bothOn, claude, customReviewer, expect, fake, settings, test } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter";
const spec = `${forge}/issues/2`;
const title = "Visitors get the newsletter";
const tickets = [{ reference: `${forge}/issues/3`, title: "Visitors sign up" }];
const pr = `${forge}/pull/4`;

async function finish(agent: Agent, value: object): Promise<void> {
  expect(await agent.callTool("deliverer_report", value)).not.toHaveProperty("isError");
  agent.endTurn();
}

async function startTickets(paseo: Paseo, workspaceId: string): Promise<Agent> {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  await finish(await paseo.waitForAgent("Refine"), { briefing: `${forge}/issues/1` });
  await finish(await paseo.waitForAgent("Spec"), { spec, title });
  await finish(await paseo.waitForAgent("Trim"), { spec });
  return paseo.waitForAgent("Tickets");
}

async function startImplement(paseo: Paseo, workspaceId: string): Promise<Agent> {
  await finish(await startTickets(paseo, workspaceId), { tickets });
  return paseo.waitForAgent("Implement");
}

// A reload is also what an update of the plugin is to a run.
test("a run is there again after a reload of the plugin", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.stages[0]?.agents[0]?.created).toBe(true);
  const before = events.at(-1);

  await paseo.reloadPlugin();
  expect(paseo.plugin.watch(runSubscription, { workspaceId }).events).toEqual([before]);
  const again = await paseo.plugin.call(startRunRpc, { workspaceId, work });
  expect(again.reasons).toMatchObject([{ title: "This workspace already has a run" }]);
  expect(paseo.agents).toHaveLength(1);
});

// The human can have made a copy of a run, before they try something.
test("other files beside those of the runs count for nothing", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  const folder = path.join(paseo.dataDir, "runs");
  copyFileSync(path.join(folder, `${workspaceId}.json`), path.join(folder, `${workspaceId}_backup.json`));
  writeFileSync(path.join(folder, "100% broken.json"), "{");
  await finish(refine, { briefing: `${forge}/issues/1` });
  await paseo.waitForAgent("Spec");
  await paseo.reloadPlugin();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.stages.find(({ name }) => name === "Spec")?.state).toBe("running");
});

// Leaves the run as a version without this stage has stored it.
function forget(stage: StageId, paseo: Paseo, workspaceId: string): void {
  const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
  const run = JSON.parse(readFileSync(file, "utf8"));
  run.agents = run.agents.filter((agent: { stage: string }) => agent.stage !== stage);
  writeFileSync(file, JSON.stringify(run));
}

// The plugin is updated from a version without Trim.
test("a run that has not left Spec gets Trim next", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  await finish(await paseo.waitForAgent("Refine"), { briefing: `${forge}/issues/1` });
  const specAgent = await paseo.waitForAgent("Spec");
  await paseo.reloadPlugin();
  await finish(specAgent, { spec, title });
  expect((await paseo.waitForAgent("Trim")).created.prompt).toContain(spec);
});

test("a run that was past Spec before Trim existed goes on to its end without it", async ({ paseo, workspaceId }) => {
  const ticketsAgent = await startTickets(paseo, workspaceId);
  await paseo.reloadPlugin(() => forget("trim", paseo, workspaceId));

  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const states = () => events.at(-1)?.run?.stages.map(({ name, state }) => `${name}: ${state}`);
  expect(states()).toEqual([
    "Refine: finished",
    "Spec: finished",
    "Trim: not started",
    "Tickets: running",
    "Implement: not started",
    "Settle: not started",
    "PR: not started",
    "Merge: not started",
    "Rollout: not started",
  ]);
  const started = paseo.agents.length;
  await finish(ticketsAgent, { tickets });
  await finish(await paseo.waitForAgent("Implement"), { pr });
  await finish(await paseo.waitForAgent("Settle"), { pr });
  await finish(await paseo.waitForAgent("PR"), { pr });
  await finish(await paseo.waitForAgent("Merge"), { merged: true });
  await finish(await paseo.waitForAgent("Rollout"), { ending: "shipped" });
  await expect.poll(() => events.at(-1)?.run?.summary).toMatchObject({ pr, spec });
  expect(states()).toEqual([
    "Refine: finished",
    "Spec: finished",
    "Trim: not started",
    "Tickets: finished",
    "Implement: finished",
    "Settle: finished",
    "PR: finished",
    "Merge: finished",
    "Rollout: finished",
  ]);
  expect(paseo.agents.slice(started).map(({ created }) => created.title)).toEqual([
    "Implement",
    "Settle",
    "PR",
    "Merge",
    "Rollout",
  ]);
});

// Leaves the run as a version whose Spec reported no title has stored it.
function forgetTitle(paseo: Paseo, workspaceId: string): void {
  const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
  const run = JSON.parse(readFileSync(file, "utf8"));
  for (const { report } of run.agents) delete report?.title;
  writeFileSync(file, JSON.stringify(run));
}

// The plugin is updated from a version whose Spec reported no title.
test("a run whose stored spec has no title goes on", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  await finish(await paseo.waitForAgent("Refine"), { briefing: `${forge}/issues/1` });
  await finish(await paseo.waitForAgent("Spec"), { spec, title });
  const trim = await paseo.waitForAgent("Trim");
  await expect.poll(() => paseo.workspace(workspaceId).name).toBe(title);
  paseo.workspace(workspaceId).name = "Letters";
  await paseo.reloadPlugin(() => forgetTitle(paseo, workspaceId));
  await finish(trim, { spec });
  expect((await paseo.waitForAgent("Tickets")).created.prompt).toContain(spec);
  expect(paseo.workspace(workspaceId).name).toBe("Letters");
});

// The update cut off the call of a report that was already stored, and the agent calls again.
test("a report of Spec that was stored without a title is accepted again with one, without effect", async ({
  paseo,
  workspaceId,
}) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  await finish(await paseo.waitForAgent("Refine"), { briefing: `${forge}/issues/1` });
  const specAgent = await paseo.waitForAgent("Spec");
  await specAgent.callTool("deliverer_report", { spec, title });
  await expect.poll(() => paseo.workspace(workspaceId).name).toBe(title);
  paseo.workspace(workspaceId).name = "Letters";
  await paseo.reloadPlugin(() => forgetTitle(paseo, workspaceId));
  expect(await specAgent.callTool("deliverer_report", { spec, title })).toEqual({
    text: "This was already accepted. End your turn.",
  });
  specAgent.endTurn();
  await paseo.waitForAgent("Trim");
  expect(paseo.workspace(workspaceId).name).toBe("Letters");
});

// The plugin is updated from a version without Settle.
test("a run that has not left Implement gets Settle next", async ({ paseo, workspaceId }) => {
  const implement = await startImplement(paseo, workspaceId);
  await paseo.reloadPlugin();
  await finish(implement, { pr });
  expect((await paseo.waitForAgent("Settle")).created.prompt).toContain(`the draft PR ${pr}.`);
});

test("a run that was past Implement before Settle existed goes on to its end without it", async ({
  paseo,
  workspaceId,
}) => {
  await finish(await startImplement(paseo, workspaceId), { pr });
  await finish(await paseo.waitForAgent("Settle"), { pr });
  const prAgent = await paseo.waitForAgent("PR");
  await paseo.reloadPlugin(() => forget("settle", paseo, workspaceId));

  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const states = () =>
    events
      .at(-1)
      ?.run?.stages.slice(4)
      .map(({ name, state }) => `${name}: ${state}`);
  expect(states()).toEqual([
    "Implement: finished",
    "Settle: not started",
    "PR: running",
    "Merge: not started",
    "Rollout: not started",
  ]);
  expect(events.at(-1)?.run?.stages.at(-3)).toMatchObject({
    agents: [{ startedWith: `${pr}\n${spec}`, retry: { references: [{ value: pr }, { value: spec }] } }],
  });
  const started = paseo.agents.length;
  await finish(prAgent, { pr });
  await finish(await paseo.waitForAgent("Merge"), { merged: true });
  await finish(await paseo.waitForAgent("Rollout"), { ending: "shipped" });
  await expect.poll(() => events.at(-1)?.run?.summary).toMatchObject({ pr, spec });
  expect(states()).toEqual([
    "Implement: finished",
    "Settle: not started",
    "PR: finished",
    "Merge: finished",
    "Rollout: finished",
  ]);
  expect(paseo.agents.slice(started).map(({ created }) => created.title)).toEqual(["Merge", "Rollout"]);
});

// The plugin is updated from a version without Review, whose settings lack its reviewers, and they are switched on then.
test("a run that was past Settle before Review existed goes on to its end without it", async ({
  paseo,
  workspaceId,
}) => {
  await finish(await startImplement(paseo, workspaceId), { pr });
  await finish(await paseo.waitForAgent("Settle"), { pr });
  const prAgent = await paseo.waitForAgent("PR");
  await paseo.reloadPlugin(() => {
    paseo.settings = settings({ default: fake }, bothOn());
  });

  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const names = () =>
    events
      .at(-1)
      ?.run?.stages.slice(4)
      .map(({ name }) => name);
  expect(names()).toEqual(["Implement", "Settle", "PR", "Merge", "Rollout"]);
  const started = paseo.agents.length;
  await finish(prAgent, { pr });
  await finish(await paseo.waitForAgent("Merge"), { merged: true });
  await finish(await paseo.waitForAgent("Rollout"), { ending: "shipped" });
  await expect.poll(() => events.at(-1)?.run?.summary).toMatchObject({ pr, spec });
  expect(names()).toEqual(["Implement", "Settle", "PR", "Merge", "Rollout"]);
  expect(paseo.agents.slice(started).map(({ created }) => created.title)).toEqual(["Merge", "Rollout"]);
});

// The plugin is updated from a version whose last stage was Ship, which stored its agent under that name.
test("a run with a Ship agent is unreadable, and its file stays as it was", async ({ paseo, workspaceId }) => {
  await finish(await startImplement(paseo, workspaceId), { pr });
  await finish(await paseo.waitForAgent("Settle"), { pr });
  await finish(await paseo.waitForAgent("PR"), { pr });
  const last = await paseo.waitForAgent("Merge");
  const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
  let before = "";
  await paseo.reloadPlugin(() => {
    const run = JSON.parse(readFileSync(file, "utf8"));
    run.agents.at(-1).stage = "ship";
    before = JSON.stringify(run);
    writeFileSync(file, before);
  });

  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const why = { title: "The file of this run is damaged", detail: expect.stringMatching(/^agents\.7\.stage: Invalid/) };
  await expect.poll(() => events.at(-1)).toMatchObject({ run: null, unreadable: { reasons: [why] } });
  expect(await last.callTool("deliverer_report", { merged: true })).toMatchObject({ isError: true });
  last.endTurn();
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.reloadPlugin();
  expect(readFileSync(file, "utf8")).toBe(before);
});

// Such a run was stopped between PR and Ship, so its file names no stage after PR.
test("a run that was stopped before Ship goes on with Merge", async ({ paseo, workspaceId }) => {
  await finish(await startImplement(paseo, workspaceId), { pr });
  await finish(await paseo.waitForAgent("Settle"), { pr });
  const prAgent = await paseo.waitForAgent("PR");
  await prAgent.callTool("deliverer_report", { pr });
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.reloadPlugin(() => {
    const run = JSON.parse(readFileSync(path.join(paseo.dataDir, "runs", `${workspaceId}.json`), "utf8"));
    expect(run.agents.at(-1)).toMatchObject({ stage: "pr", report: { pr } });
  });

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await finish(await paseo.waitForAgent("Merge"), { merged: true });
  await finish(await paseo.waitForAgent("Rollout"), { ending: "shipped" });
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.summary).toMatchObject({ pr, spec, ending: "shipped" });
});

test("a run is one file with a format number", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  const { id, directory } = refine.createWorkspace("sign-up");
  const child = await refine.createChild({ title: "Sign up", provider: "fake/large", workspaceId: id });
  child.endTurn();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.stages[0]?.agents[0]?.children[0]?.state).toBe("finished");

  const { commit, date } = triedSkills;
  const skills = { from: "tried", commit, date, copy: expect.any(String) };
  const folder = path.join(paseo.dataDir, "runs");
  const files = readdirSync(folder);
  expect(files).toHaveLength(1);
  expect(JSON.parse(readFileSync(path.join(folder, files[0] ?? ""), "utf8"))).toEqual({
    format: 1,
    workspaceId,
    work,
    startedOn: "newsletter",
    branchCreated: expect.stringMatching(/^[0-9a-f]{40} \d+$/),
    agents: [
      {
        id: refine.id,
        stage: "refine",
        skills,
        created: true,
        rounds: [],
        inTurn: true,
        uses: { provider: "fake", model: "large" },
        startedAt: expect.any(Number),
        turns: [{ beganAt: expect.any(Number) }],
        costLacks: "running turn",
        finished: false,
        children: [
          {
            id: child.id,
            parentId: refine.id,
            title: "Sign up",
            workspaceId: id,
            branch: "sign-up",
            created: true,
            inTurn: false,
            lastTurn: { kind: "completed" },
            endedTurnId: expect.any(String),
            uses: { provider: "fake", model: "large" },
            turnHasEnded: true,
            costLacks: "ended turn",
            startedAt: expect.any(Number),
            endedAt: expect.any(Number),
            turns: [{ beganAt: expect.any(Number), endedAt: expect.any(Number), id: expect.any(String) }],
          },
        ],
      },
    ],
    childWorkspaces: [
      {
        id,
        directory,
        root: directory,
        isWorktree: true,
        isMade: true,
        since: expect.any(Number),
        repository: realpathSync(path.join(paseo.workspace(workspaceId).directory, ".git")),
        branches: [
          { name: "sign-up", created: expect.stringMatching(/^[0-9a-f]{40} \d+$/), isOwn: true, hasWork: false },
        ],
      },
    ],
  });
});

test("a run with Review holds its reviewers before Paseo creates its agent", async ({ paseo, workspaceId }) => {
  await finish(await startImplement(paseo, workspaceId), { pr });
  const settle = await paseo.waitForAgent("Settle");
  paseo.settings = settings(
    { default: fake },
    {
      codeReview: { isOn: true, row: { ...claude, mode: "default" } },
      custom: [customReviewer({ name: "Wording", prompt: "Look for long sentences.", row: fake })],
    },
  );
  const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
  // The stand-in looks there as soon as it is asked to create an agent.
  const whenAsked = new Promise<string>((resolve) => {
    vi.spyOn(paseo.creations, "get").mockImplementationOnce(() => {
      resolve(readFileSync(file, "utf8"));
      return undefined;
    });
  });
  await finish(settle, { pr });
  expect(JSON.parse(await whenAsked).agents.at(-1)).toMatchObject({
    stage: "review",
    created: false,
    reviewers: [
      {
        kind: "codeReview",
        name: "Code review",
        row: { provider: "claude-work", model: "large", thinking: null, mode: "default" },
      },
      {
        kind: "custom",
        name: "Wording",
        prompt: "Look for long sentences.",
        row: { provider: "fake", model: "large", thinking: null, mode: "auto" },
      },
    ],
  });
});

// The plugin is updated from a version that did not store the reviewers, or goes back from one that stores more of them.
test.for([
  ["without its reviewers", undefined],
  ["with more about a reviewer", { newer: true }],
] as const)("a Review that was stored %s goes on", async ([, added], { paseo, workspaceId }) => {
  await finish(await startImplement(paseo, workspaceId), { pr });
  const settle = await paseo.waitForAgent("Settle");
  paseo.settings = settings({ default: fake }, bothOn());
  await finish(settle, { pr });
  const review = await paseo.waitForAgent("Review");
  await paseo.reloadPlugin(() => {
    const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
    const run = JSON.parse(readFileSync(file, "utf8"));
    const agent = run.agents.at(-1);
    if (added) Object.assign(agent.reviewers[0].row, added);
    else delete agent.reviewers;
    writeFileSync(file, JSON.stringify(run));
  });
  await review.createChild({ title: "Code review", provider: "claude-work/large", settings: { modeId: "auto" } });
  await finish(review, { pr });
  await paseo.waitForAgent("PR");
});

// The plugin is updated from a version that did not know usage limits.
test("a failed turn that was stored without a code is any other failure", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  refine.endTurn({ kind: "failed", error: { message: "Out of tokens", code: "rate_limit" } });
  await paseo.stopPlugin();

  const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
  const run = JSON.parse(readFileSync(file, "utf8"));
  const [agent] = run.agents;
  expect(run.format).toBe(1);
  expect(agent.lastTurn).toEqual({ kind: "failed", message: "Out of tokens", code: "rate_limit" });
  delete agent.lastTurn.code;
  writeFileSync(file, JSON.stringify(run));

  await paseo.startPlugin();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  expect(events.at(-1)?.run?.stages[0]?.agents).toMatchObject([
    { state: "failed", failure: [{ title: "Its last turn failed", detail: "Out of tokens" }] },
  ]);
  await expect.poll(() => paseo.notifications).toMatchObject([{ title: "Refine failed" }]);
});

// Going back to an older version must not lose what the newer one stored, where the older one can do without it.
test("a field of a newer version survives a change by this one", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  const question = {
    title: "Where it shows",
    body: "On every page?",
    options: [{ label: "Only at the end" }, { label: "On every page" }],
    recommended: "Only at the end",
  };
  await refine.callTool("deliverer_report", { briefing: "https://github.com/slamdev/newsletter/issues/7" });
  await refine.callTool("deliverer_ask", { questions: [question] });
  const { id } = refine.createWorkspace("explore");
  await refine.createChild({ title: "Explore", provider: "fake/large", workspaceId: id });
  await paseo.stopPlugin();

  const file = path.join(paseo.dataDir, "runs", `${workspaceId}.json`);
  const run = JSON.parse(readFileSync(file, "utf8"));
  const [agent] = run.agents;
  const [round] = agent.rounds;
  const [firstQuestion] = round.questions;
  const [workspace] = run.childWorkspaces;
  const parts = [run, agent, agent.skills, agent.report, round, firstQuestion, agent.children[0], workspace];
  for (const part of [...parts, firstQuestion.options[0]]) part.newer = true;
  writeFileSync(file, JSON.stringify(run));

  await paseo.startPlugin();
  // Both go on with their turns, which count anew from the start of the plugin.
  for (const one of [agent, agent.children[0]]) one.turns.push({ beganAt: expect.any(Number) });
  round.answers = [{ picks: ["Only at the end"], text: "" }];
  await paseo.plugin.call(saveAnswersRpc, { agentId: refine.id, roundId: round.id, answers: round.answers });
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(run);
});
