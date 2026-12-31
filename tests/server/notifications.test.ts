import { vi } from "vitest";
import { continueRunRpc, retryRpc, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import { bothOn, commit, expect, fake, settings, test as base } from "./test";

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

// The provider's words alone make no usage limit.
test("each failed turn calls the human with the reason", async ({ paseo, refine }) => {
  const failed = { title: "Refine failed", body: `${firstLine}\nIts last turn failed: ${limit}` };
  refine.endTurn({ kind: "failed", error: { message: limit } });
  await expect.poll(() => paseo.notifications).toMatchObject([failed]);
  await refine.hear("continue");
  refine.endTurn({ kind: "failed", error: { message: limit } });
  await expect.poll(() => paseo.notifications).toMatchObject([failed, failed]);
});

const limit = "You've hit your limit · resets 3pm";

const hitLimit = (agent: Agent) => agent.endTurn({ kind: "failed", error: { message: limit, code: "rate_limit" } });

// Lets this much time go by, besides the time that the test itself takes.
const timed = test.extend<{ pass: (seconds: number) => Promise<void> }>({
  // Once the run has started, so that its own timers are real ones.
  pass: async ({ refine }, use) => {
    expect(refine.isInTurn).toBe(true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      await use(async (seconds) => {
        // Paseo tells of an agent a moment after the hook.
        await new Promise(setImmediate);
        await vi.advanceTimersByTimeAsync(seconds * 1000);
      });
    } finally {
      vi.useRealTimers();
    }
  },
});

// Paseo takes the watch away at once. It tells the agent up to 40 seconds later, and may have to start its program first.
timed(
  "the end of a pull request that the agent watched calls the human only if no turn follows",
  async ({ refine, titles, pass }) => {
    const watch = async () => {
      refine.waitFor({ watches: 1 });
      refine.endTurn();
      await pass(1);
      refine.startTurn();
      refine.endTurn();
      await pass(1);
      refine.waitFor({});
      await pass(50);
      expect(titles()).toEqual([]);
    };
    await watch();
    refine.startTurn();
    await pass(10);
    expect(titles()).toEqual([]);
    await watch();
    await pass(15);
    expect(titles()).toEqual(["Refine needs your reply"]);
  },
);

// An agent that watches a pull request, in its next turn.
async function wakeWatching(refine: Agent, pass: (seconds: number) => Promise<void>): Promise<void> {
  refine.waitFor({ watches: 1 });
  refine.endTurn();
  await pass(1);
  refine.startTurn();
  await pass(1);
}

timed(
  "the end of a watched pull request during a turn calls the human only if no turn follows",
  async ({ refine, titles, pass }) => {
    await wakeWatching(refine, pass);
    refine.waitFor({});
    await pass(5);
    refine.endTurn();
    await pass(50);
    expect(titles()).toEqual([]);
    refine.startTurn();
    await pass(1);
    refine.endTurn();
    await pass(1);
    expect(titles()).toEqual(["Refine needs your reply"]);
  },
);

// Paseo hands on what waited for the end of a turn without saying that the agent was idle in between.
timed(
  "the news of a pull request that came during a turn is not waited for again",
  async ({ refine, titles, pass }) => {
    await wakeWatching(refine, pass);
    refine.waitFor({});
    await pass(35);
    refine.endTurn({ kind: "completed" }, { followedAtOnce: true });
    await pass(1);
    refine.endTurn();
    await pass(1);
    expect(titles()).toEqual(["Refine needs your reply"]);
  },
);

timed(
  "an agent whose watch the human ended calls them also when Paseo fails to answer once",
  async ({ paseo, refine, titles, pass }) => {
    await wakeWatching(refine, pass);
    refine.endTurn();
    await pass(1);
    refine.waitFor({});
    await pass(1);
    paseo.cannotLookUp = refine;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await pass(65);
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
    paseo.cannotLookUp = undefined;
    expect(titles()).toEqual([]);
    await pass(65);
    expect(titles()).toEqual(["Refine needs your reply"]);
  },
);

// Paseo tells nothing of that by itself.
timed(
  "the end of the last subagent of a provider calls the human for an agent that stands still",
  async ({ refine, titles, pass }) => {
    refine.endTurn();
    await pass(1);
    refine.startTurn();
    refine.waitFor({ subagents: 1 });
    refine.endTurn();
    await pass(130);
    expect(titles()).toEqual([]);
    refine.waitFor({});
    await pass(65);
    expect(titles()).toEqual(["Refine needs your reply"]);
  },
);

timed("a usage limit that lasts calls the human once, after two minutes", async ({ paseo, refine, pass }) => {
  hitLimit(refine);
  await pass(118);
  expect(paseo.notifications).toEqual([]);
  await pass(4);
  expect(paseo.notifications).toMatchObject([
    { title: "Refine failed", body: `${firstLine}\nIts last turn failed: ${limit}` },
  ]);
  await pass(600);
  expect(paseo.notifications).toHaveLength(1);
});

// Another plugin moves the agent to an account with room, twice.
timed("a usage limit that is over within two minutes calls nobody", async ({ refine, titles, pass }) => {
  hitLimit(refine);
  await pass(100);
  await refine.hear("Continue");
  await pass(10);
  hitLimit(refine);
  await pass(100);
  expect(titles()).toEqual([]);
  await refine.hear("Continue");
  await pass(600);
  expect(titles()).toEqual([]);
});

timed("a usage limit that comes back gets two minutes of its own", async ({ refine, titles, pass }) => {
  hitLimit(refine);
  await pass(100);
  await refine.hear("Continue");
  hitLimit(refine);
  await pass(118);
  expect(titles()).toEqual([]);
  await pass(4);
  expect(titles()).toEqual(["Refine failed"]);
  await refine.hear("Continue");
  hitLimit(refine);
  await pass(118);
  expect(titles()).toHaveLength(1);
  await pass(4);
  expect(titles()).toEqual(["Refine failed", "Refine failed"]);
});

timed("the Run tab shows a usage limit at once", async ({ paseo, workspaceId, refine, titles, pass }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  hitLimit(refine);
  await pass(1);
  expect(events.at(-1)?.run?.stages[0]).toMatchObject({
    state: "failed",
    agents: [{ state: "failed", failure: [{ title: "Its last turn failed", detail: limit }] }],
  });
  expect(titles()).toEqual([]);
});

timed("another failure soon after a usage limit calls the human at once", async ({ paseo, refine, pass }) => {
  hitLimit(refine);
  await pass(30);
  await refine.hear("Continue");
  refine.endTurn({ kind: "failed", error: { message: "Overloaded", code: "server_error" } });
  await pass(1);
  expect(paseo.notifications).toMatchObject([
    { title: "Refine failed", body: `${firstLine}\nIts last turn failed: Overloaded` },
  ]);
  await pass(600);
  expect(paseo.notifications).toHaveLength(1);
});

timed("an agent that is archived at its usage limit calls the human at once", async ({ paseo, refine, pass }) => {
  hitLimit(refine);
  await pass(30);
  refine.archive();
  await pass(1);
  expect(paseo.notifications).toMatchObject([
    { title: "Refine failed", body: expect.stringContaining("This agent was archived") },
  ]);
});

timed("what the human can answer calls them at once during a usage limit", async ({ refine, titles, pass }) => {
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  await ask(refine, "By mail?");
  hitLimit(refine);
  await pass(1);
  expect(titles()).toEqual(["Refine · 1 question"]);
  await pass(30);
  await child.askPermission({ kind: "tool", name: "Bash" });
  await pass(1);
  expect(titles()).toEqual(["Refine · 1 question", "Refine needs a permission"]);
  await pass(84);
  expect(titles()).toHaveLength(2);
  await pass(6);
  expect(titles()).toEqual(["Refine · 1 question", "Refine needs a permission", "Refine failed"]);
});

for (const how of ["reload of the plugin", "restart of Paseo"]) {
  timed(`a ${how} starts the two minutes anew, and repeats no call`, async ({ paseo, refine, titles, pass }) => {
    const again = () => (how === "restart of Paseo" ? paseo.restart() : paseo.reloadPlugin());
    hitLimit(refine);
    await pass(100);
    await again();
    await pass(118);
    expect(titles()).toEqual([]);
    await pass(4);
    expect(titles()).toEqual(["Refine failed"]);
    await again();
    await pass(600);
    expect(titles()).toEqual(["Refine failed"]);
  });
}

timed("a run that is stopped at a usage limit calls nobody", async ({ paseo, workspaceId, refine, titles, pass }) => {
  hitLimit(refine);
  await pass(60);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await pass(600);
  expect(titles()).toEqual([]);

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => refine.messages).toHaveLength(1);
  refine.startTurn();
  hitLimit(refine);
  await pass(118);
  expect(titles()).toEqual([]);
  await pass(4);
  expect(titles()).toEqual(["Refine failed"]);
});

// Paseo then tells only the provider's message.
timed("a usage limit that the plugin didn't hear of calls the human at once", async ({ paseo, refine, pass }) => {
  await paseo.reloadPlugin(() => hitLimit(refine));
  await pass(2);
  expect(paseo.notifications).toMatchObject([
    { title: "Refine failed", body: `${firstLine}\nIts last turn failed: ${limit}` },
  ]);
});

timed(
  "a usage limit with a message of the plugin on its way calls nobody",
  async ({ paseo, workspaceId, refine, titles, pass }) => {
    await paseo.plugin.call(stopRunRpc, { workspaceId });
    await expect.poll(() => refine.isInTurn).toBe(false);
    await refine.hear("What were you doing?");
    let arrive = () => {};
    paseo.sendTakes = new Promise<void>((resolve) => (arrive = resolve));
    await paseo.plugin.call(continueRunRpc, { workspaceId });
    hitLimit(refine);
    await pass(10);
    arrive();
    await expect.poll(() => refine.messages).toHaveLength(1);
    refine.startTurn();
    await pass(600);
    expect(titles()).toEqual([]);
  },
);

timed(
  "a stage agent at its usage limit that Continue could not reach calls the human at once",
  async ({ paseo, workspaceId, refine, pass }) => {
    hitLimit(refine);
    await pass(30);
    paseo.cannotSend = "Paseo is busy";
    await paseo.plugin.call(continueRunRpc, { workspaceId });
    await pass(1);
    expect(paseo.notifications).toMatchObject([
      { title: "Refine failed", body: `${firstLine}\nIts last turn failed: Paseo is busy` },
    ]);
    await pass(600);
    expect(paseo.notifications).toHaveLength(1);
  },
);

const explore = { title: "Explore", provider: "fake/large" };

// With the name of the stage agent.
const childLimit = "Refine: an agent hit a usage limit";

timed(
  "a child agent at its usage limit that Continue could not reach calls the human with the provider's message",
  async ({ paseo, workspaceId, refine, pass }) => {
    hitLimit(await refine.createChild(explore));
    await pass(30);
    paseo.cannotSend = "Paseo is busy";
    await paseo.plugin.call(continueRunRpc, { workspaceId });
    await pass(118);
    expect(paseo.notifications).toEqual([]);
    await pass(4);
    expect(paseo.notifications).toMatchObject([{ title: childLimit, body: `${firstLine}\n${limit}` }]);
  },
);

timed(
  "child agents at a usage limit call the human once, as their stage's",
  async ({ paseo, workspaceId, refine, pass }) => {
    const child = await refine.createChild(explore);
    const other = await refine.createChild({ ...explore, title: "Count" });
    const grandchild = await other.createChild({ ...explore, title: "Look" });
    grandchild.endTurn({ kind: "failed", error: { message: "Too many requests", code: "rate_limit" } });
    await pass(20);
    hitLimit(child);
    await pass(98);
    expect(paseo.notifications).toEqual([]);
    await pass(4);
    const call = {
      title: childLimit,
      body: `${firstLine}\nToo many requests`,
      open: { type: "workspace", workspaceId },
      data: { workspaceId },
    };
    expect(paseo.notifications).toEqual([call]);
    await pass(600);
    expect(paseo.notifications).toEqual([call]);
  },
);

timed("child agents that go on within two minutes call nobody", async ({ refine, titles, pass }) => {
  const child = await refine.createChild(explore);
  const grandchild = await child.createChild({ ...explore, title: "Look" });
  hitLimit(grandchild);
  hitLimit(child);
  await pass(100);
  await grandchild.hear("Continue");
  await child.hear("Continue");
  await pass(600);
  expect(titles()).toEqual([]);
});

const failures: [string, (agent: Agent) => void][] = [
  ["another reason", (agent) => agent.endTurn({ kind: "failed", error: { message: "Overloaded" } })],
  ["a usage limit too", hitLimit],
];

for (const [why, fail] of failures) {
  timed(`while the stage agent has failed for ${why}, only that calls the human`, async ({ refine, titles, pass }) => {
    const child = await refine.createChild(explore);
    hitLimit(child);
    await pass(1);
    fail(refine);
    await pass(600);
    expect(titles()).toEqual(["Refine failed"]);

    await refine.hear("Continue");
    await pass(1);
    expect(titles()).toEqual(["Refine failed", childLimit]);
    fail(refine);
    await pass(600);
    expect(titles()).toEqual(["Refine failed", childLimit, "Refine failed"]);
    // The child agent was stopped all the time.
    await refine.hear("Continue");
    await pass(600);
    expect(titles()).toHaveLength(3);
  });
}

timed(
  "a new usage limit calls the human again only once no child agent was stopped at one",
  async ({ refine, titles, pass }) => {
    const child = await refine.createChild(explore);
    const other = await refine.createChild({ ...explore, title: "Count" });
    hitLimit(child);
    await pass(122);
    expect(titles()).toEqual([childLimit]);
    hitLimit(other);
    await pass(1);
    await child.hear("Continue");
    await pass(1);
    hitLimit(child);
    await pass(600);
    expect(titles()).toEqual([childLimit]);

    await child.hear("Continue");
    await other.hear("Continue");
    hitLimit(other);
    await pass(118);
    expect(titles()).toEqual([childLimit]);
    await pass(4);
    expect(titles()).toEqual([childLimit, childLimit]);
  },
);

for (const how of ["reload of the plugin", "restart of Paseo"]) {
  timed(`a ${how} starts the two minutes of a child agent anew too`, async ({ paseo, refine, titles, pass }) => {
    const again = () => (how === "restart of Paseo" ? paseo.restart() : paseo.reloadPlugin());
    const child = await refine.createChild(explore);
    hitLimit(child);
    await pass(100);
    await again();
    await pass(118);
    expect(titles()).toEqual([]);
    await pass(4);
    expect(titles()).toEqual([childLimit]);
    await paseo.reloadPlugin();
    await pass(600);
    expect(titles()).toEqual([childLimit]);
  });
}

timed(
  "a usage limit of a stage agent's child agents calls nobody once it has reported",
  async ({ paseo, refine, titles, pass }) => {
    const child = await refine.createChild(explore);
    hitLimit(child);
    await refine.callTool("deliverer_report", { briefing: "https://github.com/slamdev/newsletter/issues/7" });
    await pass(600);
    expect(titles()).toEqual([]);
    refine.endTurn();
    await paseo.waitForAgent("Spec");
    await child.hear("Continue");
    hitLimit(child);
    await pass(600);
    expect(titles()).toEqual([]);
  },
);

timed("a usage limit of a replaced agent's child agents calls nobody", async ({ paseo, refine, titles, pass }) => {
  hitLimit(await refine.createChild(explore));
  await pass(30);
  const retry = { agentId: refine.id, withAnswers: false, corrections: [] };
  expect(await paseo.plugin.call(retryRpc, retry)).toEqual({ refused: null });
  await expect.poll(() => paseo.agents).toHaveLength(3);
  await pass(600);
  expect(titles()).toEqual([]);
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

// Paseo cuts the text after 500 characters.
test("the reason of a failure is there also for work in one long paragraph", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work: "Visitors leave their address. ".repeat(30) });
  const refine = await paseo.waitForAgent("Refine");
  refine.endTurn({ kind: "failed", error: { message: "Please log in" } });
  await expect.poll(() => paseo.notifications).toHaveLength(1);
  const [work = "", ...why] = paseo.notifications[0]?.body?.split("\n") ?? [];
  expect(work).toMatch(/^(Visitors leave their address\. ){3}Vis.*…$/);
  expect(work.length).toBeLessThanOrEqual(100);
  expect(why).toEqual(["Its last turn failed: Please log in"]);
});

// Paseo cuts the title after 160 characters.
test("what an agent needs is there also for a ticket with a long title", async ({ paseo, refine, titles }) => {
  const title = "What the law asks of a newsletter, ".repeat(6).trim();
  const reference = "https://github.com/slamdev/newsletter/issues/3";
  await refine.callTool("deliverer_report", {
    map: "https://github.com/slamdev/newsletter/issues/2",
    workable: [{ reference, title, type: "grilling" }],
  });
  refine.endTurn();
  await expect.poll(() => paseo.agents).toHaveLength(2);
  await paseo.agents[1]?.askPermission({ kind: "tool", name: "Bash" });
  await expect
    .poll(titles)
    .toEqual([expect.stringMatching(/^(What the law asks of a newsletter, ){2}What.*… needs a permission$/)]);
  expect(titles()[0]?.length).toBeLessThanOrEqual(160);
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
    paseo.settings = settings({ default: fake }, isOn ? bothOn() : undefined);
    const { directory } = paseo.workspace(refine.workspaceId);
    commit(directory, "briefing.md", "spec.md", "ticket.md");
    const reports = [
      { stage: "Refine", report: { briefing: "briefing.md" } },
      { stage: "Spec", report: { spec: "spec.md", title: "Visitors get the newsletter" } },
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
    await expect.poll(titles).toEqual(["Branch ready"]);
    // The human may still talk to its agents.
    const last = await paseo.waitForAgent("PR");
    await last.hear("Why no pull request?");
    last.endTurn();
    await paseo.reloadPlugin();
    await aWhile();
    expect(titles()).toEqual(["Branch ready"]);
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
