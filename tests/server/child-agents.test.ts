import { allRunsSubscription, runSubscription, type RunView, startRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import { claude, expect, fake, settings, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter/issues";

// `startStage` plays the run up to a stage and gives its agent.
const test = base.extend<{
  startStage: (stage: "Refine" | "Trim" | "Implement" | "Settle" | "Review" | "Merge") => Promise<Agent>;
}>({
  startStage: async ({ paseo, workspaceId }, use) =>
    use(async (stage) => {
      await paseo.plugin.call(startRunRpc, { workspaceId, work });
      let agent = await paseo.waitForAgent("Refine");
      if (stage === "Refine") return agent;
      const reports = [
        ["Spec", { briefing: `${forge}/1` }],
        ["Trim", { spec: `${forge}/2`, title: "Visitors get the newsletter" }],
        ["Tickets", { spec: `${forge}/2` }],
        ["Implement", { tickets: [{ reference: `${forge}/3`, title: "Visitors sign up" }] }],
        ["Settle", { pr: "https://github.com/slamdev/newsletter/pull/9" }],
        [stage === "Review" ? "Review" : "PR", { pr: "https://github.com/slamdev/newsletter/pull/9" }],
        ["Merge", { pr: "https://github.com/slamdev/newsletter/pull/9" }],
      ] as const;
      for (const [next, report] of reports) {
        await agent.callTool("deliverer_report", report);
        agent.endTurn();
        agent = await paseo.waitForAgent(next);
        if (next === stage) break;
      }
      return agent;
    }),
});

const refusal = (provider: string, chosen: string) =>
  `This agent was not created. Agents here use provider \`${provider}\` with settings \`${chosen}\`. Create it again with exactly these.`;

test("a child with other settings than its row's is refused, and the refusal names them", async ({
  paseo,
  startStage,
}) => {
  paseo.settings = settings({ default: { ...fake, model: "small", thinking: "high" } });
  const refine = await startStage("Refine");
  const right = { title: "Explore", provider: "fake/small", settings: { modeId: "auto", thinkingOptionId: "high" } };
  const wrong = [
    { ...right, provider: "claude/small" },
    { ...right, provider: "fake/large" },
    { ...right, settings: { ...right.settings, modeId: "default" } },
    { ...right, settings: { modeId: "auto" } },
  ];
  for (const options of wrong) {
    await expect(refine.createChild(options)).rejects.toThrow(
      refusal("fake/small", '{"modeId":"auto","thinkingOptionId":"high"}'),
    );
  }
  expect(paseo.agents).toEqual([refine]);
  const child = await refine.createChild(right);
  expect(paseo.agents).toEqual([refine, child]);
});

// The implementers' row is on, so that a stage's own row and theirs differ.
const rows = { default: fake, implementer: { ...fake, model: "small" } };
const implementer = { provider: "fake/small", settings: { modeId: "auto" } };

test.for(["Implement", "Settle", "Merge"] as const)(
  "every child under %s gets the Implementer row, in whatever workspace and at any depth",
  async (stage, { paseo, startStage }) => {
    paseo.settings = settings(rows);
    const stageAgent = await startStage(stage);
    paseo.workspaces.push({ id: "wks_2", directory: paseo.workspace("wks_1").directory });
    await expect(stageAgent.createChild({ title: "Sign up", provider: "fake/large" })).rejects.toThrow(
      refusal("fake/small", '{"modeId":"auto"}'),
    );
    const child = await stageAgent.createChild({ title: "Sign up", ...implementer, workspaceId: "wks_2" });
    await expect(child.createChild({ title: "Explore", provider: "fake/large" })).rejects.toThrow(
      refusal("fake/small", '{"modeId":"auto"}'),
    );
    const grandchild = await child.createChild({ title: "Explore", ...implementer });
    await expect(grandchild.createChild({ title: "Look", provider: "fake/large" })).rejects.toThrow("not created");
  },
);

// The plugin doesn't look which child agent is a reviewer, and each may start any agent that the stage's agent may start.
test("a child under Review gets the row of a reviewer that is on or the Implementer row, in whatever workspace and at any depth", async ({
  paseo,
  startStage,
}) => {
  const review = { ...fake, mode: "default" };
  const code = { ...claude, mode: "default" };
  const security = { provider: "claude", model: "claude-opus-5-6", thinking: "medium", mode: "auto" };
  paseo.settings = settings(
    { ...rows, review },
    { codeReview: { isOn: true, row: code }, securityReview: { isOn: true, row: security } },
  );
  const agent = await startStage("Review");
  paseo.workspaces.push({ id: "wks_2", directory: paseo.workspace("wks_1").directory });
  const codeReviewer = { provider: "claude-work/large", settings: { modeId: "default" } };
  const securityReviewer = {
    provider: "claude/claude-opus-5-6",
    settings: { modeId: "auto", thinkingOptionId: "medium" },
  };
  const refused =
    'This agent was not created. The reviewer “Code review” uses provider `claude-work/large` with settings `{"modeId":"default"}`. The reviewer “Security review” uses provider `claude/claude-opus-5-6` with settings `{"modeId":"auto","thinkingOptionId":"medium"}`. Every other agent here uses provider `fake/small` with settings `{"modeId":"auto"}`. Create it again with exactly these.';
  const wrong = [
    { title: "Fix", provider: "claude-work/large", settings: { modeId: "auto" } },
    { title: "Fix", provider: "claude/claude-opus-5-6", settings: { modeId: "auto" } },
    // The row of Review itself, which is its agent's alone.
    { title: "Fix", provider: "fake/large", settings: { modeId: "default" } },
  ];
  const parents = [
    agent,
    await agent.createChild({ title: "Code review", ...codeReviewer }),
    await agent.createChild({ title: "Fix", ...implementer, workspaceId: "wks_2" }),
  ];
  for (const parent of parents) {
    for (const options of wrong) await expect(parent.createChild(options)).rejects.toThrow(refused);
    await parent.createChild({ title: "Look for bugs", ...codeReviewer });
    await parent.createChild({ title: "Look for holes", ...securityReviewer });
    await parent.createChild({ title: "Explore", ...implementer });
  }
});

const codeRow = { ...claude, mode: "default" };
const securityRow = { ...claude, model: "small" };
const asCode = { title: "Code review", provider: "claude-work/large", settings: { modeId: "default" } };
const asSecurity = { title: "Security review", provider: "claude-work/small", settings: { modeId: "auto" } };
const codeAlone = {
  codeReview: { isOn: true, row: codeRow },
  securityReview: { isOn: false, row: securityRow },
};
const otherRow = { ...codeRow, model: "small" };

test.for([
  ["has another row", { ...codeAlone, codeReview: { isOn: true, row: otherRow } }],
  ["is switched off", { ...codeAlone, codeReview: { isOn: false, row: codeRow } }],
  ["gets another one beside it", { ...codeAlone, securityReview: { isOn: true, row: securityRow } }],
] as const)(
  "a Review that has started keeps its reviewer when that one %s in the settings, also after a reload of the plugin",
  async ([, changed], { paseo, startStage }) => {
    paseo.settings = settings(rows, codeAlone);
    const review = await startStage("Review");
    // The Implementer row counts as it is when the agent is created.
    paseo.settings = settings({ ...rows, implementer: { ...fake, model: "medium" } }, changed);
    const refused =
      'This agent was not created. The reviewer “Code review” uses provider `claude-work/large` with settings `{"modeId":"default"}`. Every other agent here uses provider `fake/medium` with settings `{"modeId":"auto"}`. Create it again with exactly these.';
    const wrong = [asSecurity, { ...asCode, provider: "claude-work/small" }, { title: "Fix", ...implementer }];
    const look = async () => {
      for (const options of wrong) await expect(review.createChild(options)).rejects.toThrow(refused);
      await review.createChild(asCode);
      await review.createChild({ ...implementer, title: "Fix", provider: "fake/medium" });
    };
    await look();
    await paseo.reloadPlugin();
    await look();
  },
);

for (const [stage, row] of [
  ["Refine", "refine"],
  ["Trim", "trim"],
] as const) {
  test(`a child of ${stage} gets that stage's own row`, async ({ paseo, startStage }) => {
    paseo.settings = settings({ ...rows, [row]: { ...fake, mode: "default" } });
    const agent = await startStage(stage);
    await expect(agent.createChild({ title: "Explore", ...implementer })).rejects.toThrow(
      refusal("fake/large", '{"modeId":"default"}'),
    );
    await agent.createChild({ title: "Explore", provider: "fake/large", settings: { modeId: "default" } });
  });
}

test('a field set to "Provider\'s choice" is not compared', async ({ paseo, startStage }) => {
  paseo.settings = settings({ default: { provider: "fake", model: null, thinking: null, mode: null } });
  const refine = await startStage("Refine");
  await expect(refine.createChild({ title: "Explore", provider: "claude/default" })).rejects.toThrow(
    refusal("fake/default", "{}"),
  );
  for (const provider of ["fake/default", "fake/small"]) {
    const chosen = { modeId: "default", thinkingOptionId: "high" };
    await refine.createChild({ title: "Explore", provider, settings: chosen });
  }
});

// A child agent doesn't talk to the human.
test("a child that cannot be checked is refused, and its creator passes that on", async ({ paseo, startStage }) => {
  const refine = await startStage("Refine");
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  paseo.settings = { rows: "damaged" };
  const refused = "This agent was not created. The settings of its run cannot be read.";
  await expect(refine.createChild({ title: "Look", provider: "fake/large" })).rejects.toThrow(
    `${refused} Tell the user.`,
  );
  await expect(child.createChild({ title: "Look", provider: "fake/large" })).rejects.toThrow(
    `${refused} End your turn with this as your last message.`,
  );
});

// It could ask for a permission or go on after a stop, and nobody would know.
test("a child in a workspace that Paseo hides from the plugin is refused, with what to do instead", async ({
  paseo,
  startStage,
}) => {
  const refine = await startStage("Refine");
  const { directory } = paseo.workspace(refine.workspaceId);
  paseo.workspaces.push({ id: "wks_managed", directory, isProjectless: true });
  await expect(
    refine.createChild({ title: "Explore", provider: "fake/large", workspaceId: "wks_managed" }),
  ).rejects.toThrow('The run cannot see its workspace. Create one with `isolation: "worktree"`');
  expect(paseo.agents).toEqual([refine]);
});

// Paseo also opens an agent like a new one when the human hands its chat to another provider.
test("a child that runs is not refused after a change of the settings", async ({ paseo, startStage }) => {
  const refine = await startStage("Refine");
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  paseo.settings = settings({ default: { ...fake, model: "small" } });
  await child.open("create");
  await paseo.reloadPlugin();
  expect(child.tools).toEqual(["deliverer_skill"]);
});

test("an agent of no run starts children as it likes", async ({ paseo, workspaceId, startStage }) => {
  await startStage("Refine");
  const config = { provider: "claude/claude-opus-5-6" };
  await paseo.api.workspaces.ref(workspaceId).agents.create({ title: "Everyday", prompt: "Fix the login", config });
  const everyday = await paseo.waitForAgent("Everyday");
  const child = await everyday.createChild({ title: "Explore", provider: "fake/small" });
  expect(child.tools).toEqual([]);
});

test("a child gets the skills of its stage agent, and no tool that reaches the human or moves the run", async ({
  paseo,
  startStage,
}) => {
  const refine = await startStage("Refine");
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  const grandchild = await child.createChild({ title: "Look", provider: "fake/large" });
  await paseo.reloadPlugin();
  for (const agent of [child, grandchild]) {
    expect(agent.tools).toEqual(["deliverer_skill"]);
    expect(await agent.callTool("deliverer_skill", { name: "tdd" })).toEqual(
      await refine.callTool("deliverer_skill", { name: "tdd" }),
    );
  }
});

test("a child's own question tool is declined with the way to ask", async ({ startStage }) => {
  const refine = await startStage("Refine");
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  expect(await child.askPermission({ kind: "question", name: "AskUserQuestion" })).toEqual({
    type: "deny",
    message:
      "Not shown to the user. If your rules say that nobody answers questions, decide yourself and say so in your result. Otherwise end your turn with the question as your last message.",
  });
});

type ChildView = RunView["stages"][number]["agents"][number]["children"][number];

const shownChildren = (run: RunView | null | undefined, stage: string): ChildView[] =>
  run?.stages.find(({ name }) => name === stage)?.agents.flatMap(({ children }) => children) ?? [];

test("the Run tab lists each child under the one that started it, also after a reload", async ({
  paseo,
  workspaceId,
  startStage,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const implement = await startStage("Implement");
  const start = (agent: Agent, title: string) => agent.createChild({ title, provider: "fake/large" });
  const signUp = await start(implement, "Sign up");
  const leave = await start(implement, "Leave");
  const explore = await start(signUp, "Explore");
  const look = await start(explore, "Look");
  const stats = { times: { working: 0, elapsed: 0 }, uses: [{ provider: "fake", model: "large" }] };
  const list = [
    { id: signUp.id, name: "Sign up", depth: 1, state: "running", stats },
    { id: explore.id, name: "Explore", depth: 2, state: "running", stats },
    { id: look.id, name: "Look", depth: 3, state: "running", stats },
    { id: leave.id, name: "Leave", depth: 1, state: "running", stats },
  ];
  await expect.poll(() => shownChildren(events.at(-1)?.run, "Implement")).toEqual(list);
  expect(shownChildren(events.at(-1)?.run, "Refine")).toEqual([]);

  await paseo.reloadPlugin();
  const again = paseo.plugin.watch(runSubscription, { workspaceId });
  expect(shownChildren(again.events[0]?.run, "Implement")).toEqual(list);
});

test("a refused child fails nothing and leaves nothing in the Run tab", async ({ paseo, workspaceId, startStage }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const refine = await startStage("Refine");
  await expect.poll(() => events.at(-1)?.run?.stages[0]?.agents[0]?.created).toBe(true);
  const before = events.at(-1);
  await expect(refine.createChild({ title: "Explore", provider: "fake/small" })).rejects.toThrow("not created");
  expect(events.at(-1)).toEqual(before);
});

// Its program is missing, for example. Its parent hears of it from the tool.
test("a child that Paseo could not start is not shown", async ({ paseo, workspaceId, startStage }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const refine = await startStage("Refine");
  paseo.cannotStart = "spawn fake-agent ENOENT";
  await expect(refine.createChild({ title: "Explore", provider: "fake/large" })).rejects.toThrow("ENOENT");
  expect(events.at(-1)?.run?.stages[0]).toMatchObject({ state: "running", agents: [{ children: [] }] });
});

const limit = { kind: "failed", error: { message: "You've hit your limit" } } as const;

test("a child is running until its turn is over and nothing it waits for is left", async ({
  paseo,
  workspaceId,
  startStage,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const refine = await startStage("Refine");
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  const becomes = (state: string, stage: string) =>
    expect
      .poll(() => events.at(-1)?.run?.stages[0])
      .toMatchObject({ state: stage, agents: [{ state: stage, children: [{ state }] }] });

  await becomes("running", "running");
  child.waitFor({ commands: 1 });
  child.endTurn();
  await becomes("running", "running");
  child.waitFor({});
  await becomes("finished", "running");
  // The stage agent answers its question, for example.
  child.startTurn();
  await becomes("running", "running");
  // The stage agent hears of it and deals with it.
  child.endTurn(limit);
  await becomes("failed", "running");
  await child.hear("Go on");
  await becomes("running", "running");
  child.endTurn({ kind: "canceled", reason: "Interrupted" });
  await becomes("stopped", "running");
  child.archive();
  await becomes("finished", "running");
  expect(refine.messages).toEqual([]);
  expect(child.messages).toEqual([]);
});

test("a permission prompt of a child, at any depth, makes its stage wait for the human", async ({
  paseo,
  workspaceId,
  startStage,
}) => {
  const refine = await startStage("Refine");
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  const grandchild = await child.createChild({ title: "Look", provider: "fake/large" });
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const shows = (stage: string, ...children: string[]) =>
    expect
      .poll(() => events.at(-1)?.run?.stages[0])
      .toMatchObject({
        state: stage,
        agents: [{ state: stage, children: children.map((state) => ({ state })) }],
      });

  await shows("running", "running", "running");
  await grandchild.askPermission({ kind: "tool", name: "Bash" });
  await shows("waiting", "running", "waiting");
  const badges = paseo.plugin.watch(allRunsSubscription, {});
  expect(badges.events).toMatchObject([{ runs: [{ stage: "Refine", state: "waiting" }] }]);
  grandchild.allow();
  await shows("running", "running", "running");
});

// Paseo has put another level in its place before it asks the plugin.
test("a child with the thinking level Ultra Code is created where its row has that, and only there", async ({
  paseo,
  startStage,
}) => {
  const [provider] = paseo.providers;
  provider?.models?.[1]?.thinkingOptions?.push(
    { id: "xhigh", label: "Extra high" },
    { id: "ultracode", label: "Ultra Code" },
  );
  const small = { ...fake, model: "small" };
  const withLevel = (thinkingOptionId: string) => ({
    title: "Explore",
    provider: "fake/small",
    settings: { modeId: "auto", thinkingOptionId },
  });
  const childrenHave = (thinking: string) => settings({ default: fake, implementer: { ...small, thinking } });
  paseo.settings = childrenHave("ultracode");
  const implement = await startStage("Implement");
  await expect(implement.createChild(withLevel("xhigh"))).rejects.toThrow("not created");
  await implement.createChild(withLevel("ultracode"));
  paseo.settings = childrenHave("xhigh");
  await expect(implement.createChild(withLevel("ultracode"))).rejects.toThrow("not created");
});

test("a stage agent with the thinking level Ultra Code can create child agents with a lower one", async ({
  paseo,
  startStage,
}) => {
  const [provider] = paseo.providers;
  provider?.models?.[1]?.thinkingOptions?.push(
    { id: "medium", label: "Medium" },
    { id: "xhigh", label: "Extra high" },
    { id: "ultracode", label: "Ultra Code" },
  );
  const small = { ...fake, model: "small" };
  const childrenHave = (thinking: string) =>
    settings({ default: { ...small, thinking: "ultracode" }, implementer: { ...small, thinking } });
  paseo.settings = childrenHave("medium");
  const implement = await startStage("Implement");
  const child = { title: "Explore", provider: "fake/small" };
  await implement.createChild({ ...child, settings: { modeId: "auto", thinkingOptionId: "medium" } });

  // It inherits the rest of Ultra Code, which makes that of this level.
  paseo.settings = childrenHave("xhigh");
  const lower = { modeId: "auto", thinkingOptionId: "xhigh" };
  const right = { ...lower, features: { ultracode: false } };
  await expect(implement.createChild({ ...child, settings: lower })).rejects.toThrow(JSON.stringify(right));
  await implement.createChild({ ...child, settings: right });
});
