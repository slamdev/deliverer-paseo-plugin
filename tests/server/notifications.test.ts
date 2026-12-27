import { vi } from "vitest";
import { startRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import { claude, commit, expect, fake, settings, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter\n\nAlso on phones";
const firstLine = "Visitors leave their address to get the newsletter";

// The agent of a run's first stage in its first turn, and the titles of what called the human so far.
const test = base.extend<{ refine: Agent; titles: () => string[] }>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
  titles: async ({ paseo }, use) => use(() => paseo.notifications.map(({ title }) => title)),
});

// Longer than the plugin holds a notification back.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

const question = (title: string) => ({ title, body: "Decide this", recommended: "Yes" });

const ask = (agent: Agent, ...titles: string[]) => agent.callTool("deliverer_ask", { questions: titles.map(question) });

test("a question round calls the human once, with the way to the run", async ({ paseo, workspaceId, refine }) => {
  await ask(refine, "By mail?", "In the footer?");
  refine.endTurn();
  await expect
    .poll(() => paseo.notifications)
    .toEqual([
      {
        title: "Refine · 2 questions",
        body: firstLine,
        open: { type: "workspace", workspaceId },
        data: { workspaceId },
      },
    ]);
});

test("a round calls the human again only when another takes its place", async ({ refine, titles }) => {
  await ask(refine, "By mail?");
  refine.endTurn();
  await expect.poll(titles).toEqual(["Refine · 1 question"]);
  await refine.hear("What would the mail say?");
  await ask(refine, "By mail?");
  refine.endTurn();
  await aWhile();
  expect(titles()).toEqual(["Refine · 1 question"]);

  await refine.hear("Not by mail");
  await ask(refine, "In the footer?", "On every page?");
  refine.endTurn();
  await expect.poll(titles).toEqual(["Refine · 1 question", "Refine · 2 questions"]);
});

// The agent gets the plugin's reminder first, and works for the human as long as it is in a turn.
test("an agent that stopped in prose calls the human once for each stop", async ({ paseo, refine, titles }) => {
  refine.endTurn();
  await expect.poll(() => refine.messages).toHaveLength(1);
  await aWhile();
  expect(titles()).toEqual([]);
  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => paseo.notifications).toMatchObject([{ title: "Refine needs your reply", body: firstLine }]);
  await aWhile();
  expect(titles()).toHaveLength(1);

  // The second stop comes so soon that the first notification was only just sent.
  await refine.hear("By mail");
  refine.endTurn();
  await expect.poll(titles).toEqual(["Refine needs your reply", "Refine needs your reply"]);
});

// Paseo then says for a moment that the agent waits for nothing.
test("the end of a background command calls nobody", async ({ refine, titles }) => {
  refine.waitFor({ commands: 1 });
  refine.endTurn();
  await expect.poll(() => refine.messages).toHaveLength(1);
  refine.startTurn();
  refine.endTurn();
  await aWhile();
  refine.waitFor({ commands: 0 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  refine.startTurn();
  await aWhile();
  expect(titles()).toEqual([]);
});

test("each permission prompt calls the human once, also beside a question round", async ({ refine, titles }) => {
  await refine.askPermission({ kind: "tool", name: "Bash" });
  await expect.poll(titles).toEqual(["Refine needs a permission"]);
  refine.allow();
  await refine.askPermission({ kind: "tool", name: "Bash" });
  await expect.poll(titles).toHaveLength(2);
  await ask(refine, "By mail?");
  await expect.poll(titles).toEqual(["Refine needs a permission", "Refine needs a permission", "Refine · 1 question"]);
});

// The provider's own question tool is declined, and the agent asks again in the right way.
test("a prompt that the plugin answers itself calls nobody", async ({ refine, titles }) => {
  await refine.askPermission({ kind: "question", name: "AskUserQuestion" });
  await aWhile();
  expect(titles()).toEqual([]);
});

// It asks in its own chat, and the human follows the run by its stages.
test("a permission prompt of a child agent calls the human as its stage's", async ({ paseo, refine, titles }) => {
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  const grandchild = await child.createChild({ title: "Look", provider: "fake/large" });
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  await child.askPermission({ kind: "tool", name: "Bash" });
  await expect.poll(titles).toEqual(["Refine needs a permission"]);
  await grandchild.askPermission({ kind: "tool", name: "Bash" });
  await expect.poll(titles).toEqual(["Refine needs a permission", "Refine needs a permission"]);
  await paseo.reloadPlugin();
  await aWhile();
  expect(titles()).toHaveLength(2);
});

// The agent that started it hears of it and deals with it.
test("the end of a child agent's turn calls nobody", async ({ refine, titles }) => {
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  child.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  await child.hear("Go on");
  child.endTurn({ kind: "canceled", reason: "Stopped" });
  await child.hear("Go on");
  child.endTurn();
  await aWhile();
  expect(titles()).toEqual([]);
});

test("each failed turn calls the human with the reason", async ({ paseo, refine }) => {
  const limit = "You've hit your limit · resets 3pm";
  const failed = { title: "Refine failed", body: `${firstLine}\nIts last turn failed: ${limit}` };
  refine.endTurn({ kind: "failed", error: { message: limit } });
  await expect.poll(() => paseo.notifications).toMatchObject([failed]);
  await refine.hear("continue");
  refine.endTurn({ kind: "failed", error: { message: limit } });
  await expect.poll(() => paseo.notifications).toMatchObject([failed, failed]);
});

// Paseo archives the agents first, and has more to do before it says that the workspace is archived.
test("archiving the workspace of a run calls nobody, however long it takes", async ({
  paseo,
  workspaceId,
  refine,
  titles,
}) => {
  await refine.createChild({ title: "Explore", provider: "fake/large" });
  refine.waitFor({ childAgents: 1 });
  refine.endTurn();
  let goOn = () => {};
  paseo.archiveTakes = new Promise((resolve) => (goOn = resolve));
  const archived = paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(() => refine.snapshot.archivedAt).not.toBeNull();
  await aWhile();
  goOn();
  await archived;
  await aWhile();
  expect(titles()).toEqual([]);
});

test("an agent that is archived alone calls the human", async ({ refine, titles }) => {
  refine.endTurn();
  refine.archive();
  await expect.poll(titles).toEqual(["Refine failed"]);
});

test("a stage that could not be started calls the human", async ({ paseo, refine }) => {
  paseo.settings = settings({ default: fake, spec: { ...fake, model: "fable" } });
  await refine.callTool("deliverer_report", { briefing: "https://github.com/slamdev/newsletter/issues/7" });
  refine.endTurn();
  await expect
    .poll(() => paseo.notifications)
    .toMatchObject([
      {
        title: "Spec failed",
        body: `${firstLine}\nSpec: this model is no longer offered: The Spec row is set to “fable”. Choose another model.`,
      },
    ]);
});

test.for([
  { with: "without Review", isOn: false },
  { with: "with Review", isOn: true },
])(
  "a run $with calls the human when it is finished, and no stage before its end does",
  async ({ isOn }, { paseo, refine, titles }) => {
    paseo.settings = settings({ default: fake, review: claude }, { isOn });
    const { directory } = paseo.workspace(refine.workspaceId);
    commit(directory, "briefing.md", "spec.md", "ticket.md");
    const reports = [
      { stage: "Refine", report: { briefing: "briefing.md" } },
      { stage: "Spec", report: { spec: "spec.md" } },
      { stage: "Trim", report: { spec: "spec.md" } },
      { stage: "Tickets", report: { tickets: [{ reference: "ticket.md", title: "Visitors sign up" }] } },
      { stage: "Implement", report: { branch: "newsletter" } },
      { stage: "Settle", report: { branch: "newsletter" } },
      ...(isOn ? [{ stage: "Review", report: { branch: "newsletter" } }] : []),
      { stage: "PR", report: { branch: "newsletter" } },
    ];
    for (const { stage, report } of reports) {
      expect(titles()).toEqual([]);
      const agent = await paseo.waitForAgent(stage);
      expect(await agent.callTool("deliverer_report", report)).not.toHaveProperty("isError");
      agent.endTurn();
    }
    await expect.poll(titles).toEqual(["PR ready"]);
    // The human may still talk to its agents.
    const last = await paseo.waitForAgent("PR");
    await last.hear("Why no pull request?");
    last.endTurn();
    await paseo.reloadPlugin();
    await aWhile();
    expect(titles()).toEqual(["PR ready"]);
  },
);

test.for<{ need: string; bring: (agent: Agent) => unknown }>([
  {
    need: "Refine · 1 question",
    bring: async (agent) => {
      await ask(agent, "By mail?");
      agent.endTurn();
    },
  },
  { need: "Refine needs your reply", bring: (agent) => agent.endTurn({ kind: "canceled", reason: "Stopped" }) },
  { need: "Refine needs a permission", bring: (agent) => agent.askPermission({ kind: "tool", name: "Bash" }) },
  { need: "Refine failed", bring: (agent) => agent.endTurn({ kind: "failed", error: { message: "Overloaded" } }) },
])("a reload of the plugin doesn't repeat “$need”", async ({ need, bring }, { paseo, refine, titles }) => {
  await bring(refine);
  await expect.poll(titles).toEqual([need]);
  await paseo.reloadPlugin();
  await aWhile();
  expect(titles()).toEqual([need]);
});

test("a need that came up just before a reload calls the human after it", async ({ paseo, refine, titles }) => {
  await ask(refine, "By mail?");
  await paseo.reloadPlugin();
  expect(titles()).toEqual([]);
  await expect.poll(titles).toEqual(["Refine · 1 question"]);
});

test("a notification that Paseo drops, because there were too many, is sent again", async ({
  paseo,
  refine,
  titles,
}) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    paseo.tooManyNotifications = true;
    await ask(refine, "By mail?");
    await vi.advanceTimersByTimeAsync(1_000);
    paseo.tooManyNotifications = false;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(titles()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(titles()).toEqual(["Refine · 1 question"]);
  } finally {
    vi.useRealTimers();
  }
});
