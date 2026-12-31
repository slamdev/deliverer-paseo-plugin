import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import { continueRunRpc, type RunView, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import { type ResultField, setResultRpc, uncommittedFilesRpc } from "../../shared/set-result";
import type { StageId } from "../../shared/stages";
import type { Agent } from "./stand-in/agents";
import { bothOn, commit, expect, fake, git, settings, test as base, write } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter";
const issue = (number: number) => `${forge}/issues/${number}`;

const NO_LONGER_WAITS = {
  isError: true,
  text: "Not accepted: the run no longer waits for you, because the user set the result of this stage by hand. Leave everything as it is and end your turn.",
};
const IS_SET =
  "The user has set the result of this stage by hand, so the run no longer waits for you, and other agents may be at work in the same files. From now on, only answer what the user writes to you. Do not go on with the stage, and do not commit, push, merge or publish anything, even if the user allowed it before. The exception is what the user asks you for from now on. If you have not answered their last message yet, do that now.";
const STOPPED =
  "The user stopped this run and has now continued it. Carry on where you left off. A command that was cut off has to be started again.";

// Time for what must not happen, longer than the plugin holds a notification back.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

type SetResult = (stage: StageId, field: ResultField, value?: string) => Promise<string | null>;

const test = base.extend<{
  directory: string;
  // Resolves to Refine's agent.
  start: () => Promise<Agent>;
  // Resolves to why it was refused.
  set: SetResult;
  run: () => RunView | null | undefined;
  stage: (name: string) => RunView["stages"][number] | undefined;
}>({
  directory: async ({ paseo, workspaceId }, use) => use(paseo.workspace(workspaceId).directory),
  start: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(startRunRpc, { workspaceId, work });
      return paseo.waitForAgent("Refine");
    }),
  set: async ({ paseo, workspaceId }, use) =>
    use(async (stage, field, value = "") => {
      const { refused } = await paseo.plugin.call(setResultRpc, { workspaceId, stage, field, value });
      return refused;
    }),
  run: async ({ paseo, workspaceId }, use) =>
    use(() => {
      const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
      close();
      return events[0]?.run;
    }),
  stage: async ({ run }, use) => use((name) => run()?.stages.find((stage) => stage.name === name)),
});

test("each stage can be set by hand, and the next one starts with the result", async ({
  paseo,
  workspaceId,
  directory,
  start,
  set,
  run,
  stage,
}) => {
  commit(directory, "docs/spec.md", "docs/trimmed.md");
  paseo.workspace(workspaceId).name = "My newsletter";
  const refine = await start();
  expect(run()?.settable).toEqual({ stage: "refine", working: ["Refine"], tickets: [] });
  expect(await set("refine", "briefing", ` ${issue(1)}\n`)).toBeNull();
  const spec = await paseo.waitForAgent("Spec");
  expect(refine.isInTurn).toBe(false);
  expect(spec.created.prompt).toContain(`## Your input\n\n${issue(1)}\n\n`);
  expect(stage("Refine")).toMatchObject({ state: "finished", setByHand: true, agents: [{ setByHand: true }] });
  expect(stage("Spec")).not.toHaveProperty("setByHand");

  expect(await set("spec", "spec", "docs/spec.md")).toBeNull();
  const trim = await paseo.waitForAgent("Trim");
  expect(trim.created.prompt).toContain("The spec to check is docs/spec.md.");

  expect(await set("trim", "spec", "docs/trimmed.md")).toBeNull();
  const tickets = await paseo.waitForAgent("Tickets");
  expect(tickets.created.prompt).toContain("The spec is docs/trimmed.md.");

  // The colon as in the lists that the plugin writes itself.
  expect(await set("tickets", "tickets", `${issue(3)} The form: fields\n\n  ${issue(4)}: Unsubscribe  \n`)).toBeNull();
  const implement = await paseo.waitForAgent("Implement");
  expect(implement.created.prompt).toContain(`- ${issue(3)}: The form: fields\n- ${issue(4)}: Unsubscribe\n\n`);

  expect(await set("implement", "pr", `${forge}/pull/5`)).toBeNull();
  const settle = await paseo.waitForAgent("Settle");
  expect(settle.created.prompt).toContain(`Implement handed on the draft PR ${forge}/pull/5.`);

  expect(await set("settle", "pr", `${forge}/pull/6`)).toBeNull();
  const pr = await paseo.waitForAgent("PR");
  expect(pr.created.prompt).toContain(`This run's code is in the draft PR ${forge}/pull/6.`);

  expect(await set("pr", "branch", "newsletter")).toBeNull();
  await expect
    .poll(() => run()?.summary)
    .toEqual({
      root: directory,
      pr: null,
      branch: "newsletter",
      ending: null,
      briefing: issue(1),
      map: null,
      spec: "docs/trimmed.md",
      tickets: [
        { reference: issue(3), title: "The form: fields" },
        { reference: issue(4), title: "Unsubscribe" },
      ],
    });
  expect(run()).not.toHaveProperty("settable");
  await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
  await expect.poll(() => paseo.notifications.map(({ title }) => title)).toEqual(["Branch ready"]);
  expect(paseo.workspace(workspaceId).name).toBe("My newsletter");
});

test("setting Settle starts Review where that is on, and setting Review starts PR", async ({
  paseo,
  directory,
  start,
  set,
  run,
  stage,
}) => {
  paseo.settings = settings({ default: fake }, bothOn());
  git(directory, "branch", "letters");
  await start();
  await set("refine", "briefing", issue(1));
  await paseo.waitForAgent("Spec");
  await set("spec", "spec", issue(2));
  await paseo.waitForAgent("Trim");
  await set("trim", "spec", issue(2));
  await paseo.waitForAgent("Tickets");
  await set("tickets", "tickets", `${issue(3)} Form`);
  await paseo.waitForAgent("Implement");
  await set("implement", "pr", `${forge}/pull/5`);
  await paseo.waitForAgent("Settle");
  expect(await set("settle", "pr", `${forge}/pull/6`)).toBeNull();
  const review = await paseo.waitForAgent("Review");
  expect(review.created.prompt).toContain(`Settle handed on the draft PR ${forge}/pull/6.`);
  expect(run()?.settable).toEqual({ stage: "review", working: ["Review"], tickets: [] });

  expect(await set("review", "spec", issue(2))).toBe("This stage has no such result.");
  expect(await set("review", "pr", "5")).toBe('"5" is not the full web address of a PR.');
  expect(await set("review", "branch", "news")).toBe("news does not exist in this worktree.");
  expect(await set("review", "branch", "letters")).toBeNull();
  const pr = await paseo.waitForAgent("PR");
  expect(pr.created.prompt).toContain("This run's code is on the branch `letters`.");
  expect(review.isInTurn).toBe(false);
  expect(stage("Review")).toMatchObject({ state: "finished", setByHand: true });
});

test("Refine can be set to a briefing, which leads to Spec without a map", async ({ paseo, start, set, run }) => {
  await start();
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  await paseo.waitForAgent("Spec");
  expect(run()?.stages.map(({ name }) => name)).toEqual([
    "Refine",
    "Spec",
    "Trim",
    "Tickets",
    "Implement",
    "Settle",
    "PR",
    "Merge",
    "Rollout",
  ]);
});

test("Refine can be set to a map, whose tickets a map agent looks for", async ({ paseo, start, set, run, stage }) => {
  await start();
  expect(await set("refine", "map", issue(1))).toBeNull();
  const mapAgent = await paseo.waitForAgent("Map agent");
  expect(mapAgent.created.prompt).toContain(`Read the whole map ${issue(1)}`);
  expect(stage("Refine")).toMatchObject({ state: "finished", setByHand: true });
  expect(
    run()
      ?.stages.map(({ name }) => name)
      .slice(0, 3),
  ).toEqual(["Refine", "Work the map", "Spec"]);
});

const ticket = (number: number, title: string, type: string) => ({ reference: issue(number), title, type });
const wording = ticket(2, "What does the mail say?", "grilling");
const form = ticket(3, "How does the form look?", "prototype");
const rhythm = ticket(4, "How often is there a mail?", "grilling");
const law = ticket(5, "What does the law ask?", "research");

// The agents of these tickets, of which two at most need the human at the same time.
async function workTheMap(refine: Agent, tickets: object[]): Promise<void> {
  await refine.callTool("deliverer_report", { map: issue(1), workable: tickets });
  refine.endTurn();
}

test("closing one ticket of the map stops only its agent, and the next ticket takes its place", async ({
  paseo,
  start,
  set,
  run,
  stage,
}) => {
  await workTheMap(await start(), [wording, form, rhythm]);
  const agent = await paseo.waitForAgent(wording.title);
  const other = await paseo.waitForAgent(form.title);
  await agent.createChild({ title: "Explore", provider: "fake/large" });
  await expect
    .poll(() => run()?.settable)
    .toEqual({
      stage: "workTheMap",
      working: [wording.title, "Explore", form.title],
      tickets: [
        { reference: wording.reference, title: wording.title, working: [wording.title, "Explore"] },
        { reference: form.reference, title: form.title, working: [form.title] },
        { reference: rhythm.reference, title: rhythm.title, working: [] },
      ],
    });

  expect(await set("workTheMap", "ticket", wording.reference)).toBeNull();
  await paseo.waitForAgent(rhythm.title);
  await expect.poll(() => agent.isInTurn).toBe(false);
  expect(other.isInTurn).toBe(true);
  expect(await agent.callTool("deliverer_report", { outcome: "closed", workable: [] })).toEqual(NO_LONGER_WAITS);
  expect(stage("Work the map")).toMatchObject({
    state: "running",
    agents: [{ state: "finished", setByHand: true }, { state: "running" }, { state: "running" }],
  });
  expect(stage("Work the map")).not.toHaveProperty("setByHand");
  expect(await set("workTheMap", "ticket", wording.reference)).toBe(
    "This ticket is not open any more. Nothing was set.",
  );
});

test("a ticket that waits for its start can be closed too, and never gets an agent", async ({
  paseo,
  start,
  set,
  stage,
}) => {
  await workTheMap(await start(), [wording, form, rhythm]);
  const working = [await paseo.waitForAgent(wording.title), await paseo.waitForAgent(form.title)];
  expect(await set("workTheMap", "ticket", rhythm.reference)).toBeNull();
  await expect
    .poll(() => stage("Work the map"))
    .toMatchObject({ waitingTickets: [], agents: [{}, {}, { name: rhythm.title, state: "finished", created: false }] });
  await paseo.reloadPlugin();
  for (const agent of working) {
    await agent.callTool("deliverer_report", { outcome: "closed", workable: [] });
    agent.endTurn();
  }
  await paseo.waitForAgent("Map agent");
  await aWhile();
  expect(paseo.agents.map(({ created }) => created.title)).toEqual(["Refine", wording.title, form.title, "Map agent"]);
});

test("a ticket that was closed by hand doesn't start again when the agent that named it before ends its turn", async ({
  paseo,
  start,
  set,
  stage,
}) => {
  paseo.settings = { rows: { default: fake }, parallelConversations: 1 };
  await workTheMap(await start(), [wording, law, rhythm]);
  const agent = await paseo.waitForAgent(wording.title);
  const other = await paseo.waitForAgent(law.title);
  await agent.callTool("deliverer_report", { outcome: "closed", workable: [rhythm, form] });
  await paseo.waitForAgent(rhythm.title);
  expect(await set("workTheMap", "ticket", rhythm.reference)).toBeNull();
  agent.endTurn();
  await paseo.waitForAgent(form.title);
  await aWhile();
  expect(paseo.agents.filter(({ created }) => created.title === rhythm.title)).toHaveLength(1);
  expect(stage("Work the map")?.waitingTickets).toEqual([]);

  // It was opened again since.
  await other.callTool("deliverer_report", { outcome: "closed", workable: [rhythm] });
  other.endTurn();
  await expect.poll(() => stage("Work the map")?.waitingTickets).toMatchObject([{ title: rhythm.title }]);
});

test("the whole map can be complete by hand while its tickets are worked and wait", async ({
  paseo,
  start,
  set,
  run,
  stage,
}) => {
  await workTheMap(await start(), [wording, form, rhythm, law]);
  const working = await Promise.all([wording, form, law].map(({ title }) => paseo.waitForAgent(title)));
  expect(await set("workTheMap", "complete")).toBeNull();
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.created.prompt).toContain(`## Your input\n\n${issue(1)}\n\n`);
  expect(working.map(({ isInTurn }) => isInTurn)).toEqual([false, false, false]);
  for (const agent of working) {
    expect(await agent.callTool("deliverer_report", { outcome: "closed", workable: [rhythm] })).toEqual(
      NO_LONGER_WAITS,
    );
  }
  expect(stage("Work the map")).toMatchObject({
    state: "finished",
    setByHand: true,
    waitingTickets: [],
    agents: [
      { state: "stopped", dismissed: true },
      { state: "stopped", dismissed: true },
      { state: "stopped", dismissed: true },
      { state: "finished", setByHand: true },
    ],
  });
  expect(run()?.settable).toMatchObject({ stage: "spec" });
  await aWhile();
  expect(paseo.agents).toHaveLength(5);
  expect(paseo.notifications).toEqual([]);
});

// It has done its ticket, and only writes its last message.
test("a ticket agent that has reported but is still in its turn is named and stopped too, and has finished", async ({
  paseo,
  start,
  set,
  run,
  stage,
}) => {
  await workTheMap(await start(), [wording, law]);
  const agent = await paseo.waitForAgent(wording.title);
  const other = await paseo.waitForAgent(law.title);
  const child = await agent.createChild({ title: "Explore", provider: "fake/large" });
  await agent.callTool("deliverer_report", { outcome: "closed", workable: [form] });
  expect(run()?.settable).toEqual({
    stage: "workTheMap",
    working: [wording.title, "Explore", law.title],
    tickets: [{ reference: law.reference, title: law.title, working: [law.title] }],
  });

  expect(await set("workTheMap", "complete")).toBeNull();
  const spec = await paseo.waitForAgent("Spec");
  expect([agent, child, other].map(({ isInTurn }) => isInTurn)).toEqual([false, false, false]);
  const [reported, stopped] = stage("Work the map")?.agents ?? [];
  expect(reported).toMatchObject({ name: wording.title, state: "finished" });
  expect(reported).not.toHaveProperty("setByHand");
  expect(reported).not.toHaveProperty("replaced");
  expect(stopped).toMatchObject({ name: law.title, state: "stopped" });
  await aWhile();
  expect(paseo.agents.at(-1)).toBe(spec);
  expect(stage("Work the map")).toMatchObject({ state: "finished", waitingTickets: [] });
  expect(run()?.settable).toMatchObject({ stage: "spec" });
});

test("no ticket starts once the map is complete, however late the agent that reported it ends its turn", async ({
  paseo,
  start,
  set,
  run,
  stage,
}) => {
  await workTheMap(await start(), [wording]);
  const agent = await paseo.waitForAgent(wording.title);
  await agent.callTool("deliverer_report", { outcome: "closed", workable: [form] });
  paseo.cannotStop = "The agent did not answer";
  expect(await set("workTheMap", "complete")).toBeNull();
  const spec = await paseo.waitForAgent("Spec");
  expect(agent.isInTurn).toBe(true);
  agent.endTurn();
  await aWhile();
  expect(paseo.agents.at(-1)).toBe(spec);
  expect(stage("Work the map")).toMatchObject({ state: "finished", waitingTickets: [] });
  expect(run()?.settable).toMatchObject({ stage: "spec" });
});

test("the map can be complete by hand instead of by its map agent", async ({ paseo, start, set, stage }) => {
  await workTheMap(await start(), []);
  const mapAgent = await paseo.waitForAgent("Map agent");
  expect(await set("workTheMap", "complete")).toBeNull();
  await paseo.waitForAgent("Spec");
  expect(await mapAgent.callTool("deliverer_report", { complete: true })).toEqual(NO_LONGER_WAITS);
  expect(stage("Work the map")?.agents).toMatchObject([{ id: mapAgent.id, state: "finished", setByHand: true }]);
});

const FORM = "is not the full web address of an issue or the path of a file from the repository root.";

test("what an agent could not report is refused, and the agent works on", async ({ paseo, directory, start, set }) => {
  write(directory, "docs/briefing.md");
  const refine = await start();
  expect(await set("refine", "briefing", "  ")).toBe("Enter the result first.");
  expect(await set("refine", "briefing", "#12")).toBe(`"#12" ${FORM}`);
  expect(await set("refine", "briefing", "docs/brief.md")).toBe("docs/brief.md does not exist in this worktree.");
  expect(await set("refine", "spec", issue(1))).toBe("This stage has no such result.");
  expect(await set("spec", "spec", issue(1))).toBe("The run has moved on meanwhile. Nothing was set.");
  git(directory, "checkout", "--quiet", "--detach");
  expect(await set("refine", "briefing", issue(1))).toBe(
    "This worktree is on no branch, but the run's branch is newsletter. Switch it back, then try again.",
  );
  git(directory, "checkout", "--quiet", "newsletter");
  await aWhile();
  expect(paseo.agents).toEqual([refine]);
  expect(refine.isInTurn).toBe(true);

  // It isn't committed, which blocks nothing.
  expect(await set("refine", "briefing", "docs/briefing.md")).toBeNull();
  await paseo.waitForAgent("Spec");

  git(directory, "checkout", "--quiet", "-b", "experiment");
  expect(await set("spec", "spec", issue(2))).toBe(
    "This worktree is on experiment, but the run's branch is newsletter. Switch it back, then try again.",
  );
  git(directory, "checkout", "--quiet", "newsletter");
  expect(await set("spec", "spec", issue(2))).toBeNull();
  await paseo.waitForAgent("Trim");
  expect(await set("trim", "tickets", `${issue(3)} Form`)).toBe("This stage has no such result.");
  expect(await set("trim", "spec", "docs/spec.md")).toBe("docs/spec.md does not exist in this worktree.");
  expect(await set("trim", "spec", issue(2))).toBeNull();
  await paseo.waitForAgent("Tickets");
  const words = "Every line needs the reference of a ticket, then a space and its title.";
  expect(await set("tickets", "tickets", `${issue(3)} Form\n${issue(4)}`)).toBe(words);
  expect(await set("tickets", "tickets", `${issue(3)} Form\nThe other one`)).toBe(`"The" ${FORM}`);
  expect(await set("tickets", "tickets", `${issue(3)} Form`)).toBeNull();
  await paseo.waitForAgent("Implement");
  expect(await set("implement", "pr", "5")).toBe('"5" is not the full web address of a PR.');
  expect(await set("implement", "branch", "news")).toBe("news does not exist in this worktree.");
  expect(await set("implement", "branch", "newsletter")).toBeNull();
  await paseo.waitForAgent("Settle");
  expect(await set("settle", "spec", issue(2))).toBe("This stage has no such result.");
  expect(await set("settle", "pr", "5")).toBe('"5" is not the full web address of a PR.');
  expect(await set("settle", "branch", "news")).toBe("news does not exist in this worktree.");
  expect(await set("settle", "branch", "newsletter")).toBeNull();
  expect((await paseo.waitForAgent("PR")).created.prompt).toContain("This run's code is on the branch `newsletter`.");
});

test("the form can list the files that are not committed", async ({ paseo, workspaceId, directory, start }) => {
  await start();
  const files = async () => (await paseo.plugin.call(uncommittedFilesRpc, { workspaceId })).files;
  expect(await files()).toEqual([]);
  write(directory, "docs/briefing.md");
  write(directory, "notes.txt");
  expect(await files()).toEqual(["docs/", "notes.txt"]);
});

test("the form hears why Git can't list the files, and the stage can still be set", async ({
  paseo,
  workspaceId,
  directory,
  start,
  set,
}) => {
  await start();
  writeFileSync(path.join(directory, ".git/index"), "damaged");
  expect(await paseo.plugin.call(uncommittedFilesRpc, { workspaceId })).toEqual({
    files: [],
    failure: expect.stringContaining("index file"),
  });
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  await paseo.waitForAgent("Spec");
});

const question = { title: "By mail?", body: "Decide this", recommended: "Yes" };

test("a stage that waits for answers can be set, which closes its questions", async ({
  paseo,
  start,
  set,
  run,
  stage,
}) => {
  const refine = await start();
  await refine.callTool("deliverer_ask", { questions: [question] });
  refine.endTurn();
  const roundId = stage("Refine")?.agents[0]?.round?.id ?? "";
  await expect.poll(() => paseo.notifications).toHaveLength(1);
  expect(run()?.settable).toMatchObject({ working: ["Refine"] });
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  await paseo.waitForAgent("Spec");
  expect(stage("Refine")?.agents[0]?.round).toBeNull();
  const target = { agentId: refine.id, roundId };
  expect(await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: ["Yes"], text: "" }] })).toMatchObject(
    {
      refused: expect.any(String),
    },
  );
  expect(await paseo.plugin.call(sendAnswersRpc, target)).toMatchObject({ refused: expect.any(String) });
  await aWhile();
  expect(refine.messages).toEqual([]);
  expect(paseo.notifications).toHaveLength(1);
});

test("an agent that is stopped for good reports, asks and starts nothing more", async ({ paseo, start, set }) => {
  const refine = await start();
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  const spec = await paseo.waitForAgent("Spec");
  expect([refine, child].map(({ isInTurn }) => isInTurn)).toEqual([false, false]);

  // Paseo wakes it with the news that its child agent was stopped.
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);

  await refine.hear("What did you find?");
  expect(await refine.callTool("deliverer_report", { briefing: issue(1) })).toEqual(NO_LONGER_WAITS);
  expect(await refine.callTool("deliverer_ask", { questions: [question] })).toMatchObject({ isError: true });
  refine.endTurn();
  await aWhile();
  expect(paseo.agents).toEqual([refine, child, spec]);
  expect(refine.messages.map(({ text }) => text)).toEqual([IS_SET]);
});

// The turn of the stage agent itself ends first.
test("the next stage starts only once the child agents have stopped too", async ({ paseo, start, set }) => {
  const refine = await start();
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  let end = () => {};
  paseo.cancelTakes = new Promise((resolve) => (end = resolve));
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  refine.endTurn({ kind: "canceled", reason: "Interrupted" });
  // Longer than the plugin takes to catch up after its start, which must not start the next stage either.
  await new Promise((resolve) => setTimeout(resolve, 800));
  expect(child.isInTurn).toBe(true);
  expect(paseo.agents).toEqual([refine, child]);
  end();
  await paseo.waitForAgent("Spec");
  expect(child.isInTurn).toBe(false);
});

test("the child workspaces of the stage are cleared, and unmerged work stays on its branch", async ({
  directory,
  start,
  set,
  run,
}) => {
  const refine = await start();
  const workspace = refine.createWorkspace("explore");
  const child = await refine.createChild({ title: "Explore", provider: "fake/large", workspaceId: workspace.id });
  write(workspace.directory, "notes.txt");
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  await expect.poll(() => run()?.leftovers).toEqual({ workspaces: [], branches: ["explore"] });
  expect(existsSync(workspace.directory)).toBe(false);
  expect(child.isInTurn).toBe(false);
  expect(git(directory, "show", "--name-only", "--format=", "explore").trim()).toBe("notes.txt");
});

test.for<{ how: string; bring: (agent: Agent) => void }>([
  { how: "failed", bring: (agent) => agent.endTurn({ kind: "failed", error: { message: "You've hit your limit" } }) },
  { how: "was archived", bring: (agent) => agent.archive() },
])("a stage whose agent $how can be set", async ({ bring }, { paseo, start, set, stage }) => {
  const refine = await start();
  bring(refine);
  await expect.poll(() => stage("Refine")?.state).not.toBe("running");
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  await paseo.waitForAgent("Spec");
  expect(stage("Refine")).toMatchObject({ state: "finished", setByHand: true, agents: [{ failure: [] }] });
});

// The settings name a model that the provider has withdrawn.
test("a stage that could not start can be set, and its agent never starts", async ({ paseo, start, set, stage }) => {
  const refine = await start();
  paseo.settings = settings({ default: fake, spec: { ...fake, model: "gone" } });
  await refine.callTool("deliverer_report", { briefing: issue(1) });
  refine.endTurn();
  await expect.poll(() => stage("Spec")?.state).toBe("failed");
  expect(await set("spec", "spec", issue(2))).toBeNull();
  await paseo.waitForAgent("Trim");
  expect(stage("Spec")).toMatchObject({ state: "finished", agents: [{ created: false, failure: [] }] });
  await paseo.reloadPlugin();
  // The plugin catches up with Paseo half a second after its start.
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(paseo.agents.map(({ created }) => created.title)).toEqual(["Refine", "Trim"]);
});

test("in a stopped run, the stage is set and the run goes on", async ({ paseo, workspaceId, start, set, run }) => {
  const refine = await start();
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  expect(run()?.settable).toEqual({ stage: "refine", working: [], tickets: [] });
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  const spec = await paseo.waitForAgent("Spec");
  expect(run()).not.toHaveProperty("stopped");
  await aWhile();
  expect(spec.isInTurn).toBe(true);
  expect(refine.messages).toEqual([]);
});

test("in a stopped run, closing one ticket continues the agents of the others", async ({
  paseo,
  workspaceId,
  start,
  set,
  run,
}) => {
  await workTheMap(await start(), [wording, form]);
  const agent = await paseo.waitForAgent(wording.title);
  const other = await paseo.waitForAgent(form.title);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
  expect(await set("workTheMap", "ticket", wording.reference)).toBeNull();
  await expect.poll(() => other.messages.map(({ text }) => text)).toEqual([STOPPED]);
  expect(run()).not.toHaveProperty("stopped");
  await aWhile();
  expect(agent.messages).toEqual([]);
});

test("an agent whose stage was set by hand is not continued, also when the stop cut off its answer", async ({
  paseo,
  workspaceId,
  start,
  set,
}) => {
  const refine = await start();
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  const spec = await paseo.waitForAgent("Spec");
  await refine.hear("What did you find?");
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => spec.messages.map(({ text }) => text)).toEqual([STOPPED]);
  await aWhile();
  expect(refine.messages.map(({ text }) => text)).toEqual([IS_SET]);
});

test("a stage that has reported can't be set, also while the run is stopped", async ({
  paseo,
  workspaceId,
  start,
  set,
  run,
}) => {
  const refine = await start();
  await refine.callTool("deliverer_report", { briefing: issue(1) });
  expect(run()).not.toHaveProperty("settable");
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  expect(run()).not.toHaveProperty("settable");
  expect(await set("refine", "briefing", issue(9))).toBe("The run has moved on meanwhile. Nothing was set.");
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  expect((await paseo.waitForAgent("Spec")).created.prompt).toContain(`\n\n${issue(1)}\n\n`);
});

test("a result that is set on two devices at once counts once", async ({ paseo, start, set }) => {
  await start();
  const refused = await Promise.all([set("refine", "briefing", issue(1)), set("refine", "briefing", issue(2))]);
  expect(refused.filter((why) => why === null)).toHaveLength(1);
  await paseo.waitForAgent("Spec");
  await aWhile();
  expect(paseo.agents).toHaveLength(2);
});

test("an agent that can't be stopped doesn't hold up the run", async ({ paseo, start, set, stage }) => {
  const refine = await start();
  paseo.cannotStop = "The agent did not answer";
  expect(await set("refine", "briefing", issue(1))).toBeNull();
  await paseo.waitForAgent("Spec");
  expect(refine.isInTurn).toBe(true);
  expect(stage("Refine")).toMatchObject({ state: "finished", setByHand: true });
});
