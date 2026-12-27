import { readFileSync } from "node:fs";
import path from "node:path";
import {
  allRunsSubscription,
  continueRunRpc,
  type RunView,
  runSubscription,
  startRunRpc,
  stopRunRpc,
} from "../../shared/run";
import type { Route } from "../../shared/stages";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { commit, expect, fake, settings, test as base, write } from "./test";

const ACCEPTED = { text: "Accepted. The run moves on without you. End your turn." };
const work = "Visitors leave their address to get the newsletter";
const folder = ".scratch/newsletter";

// The files were made from the texts in the spec and the tried skills, not from the plugin's code.
const promptOf = (agent: string) => readFileSync(path.join(import.meta.dirname, `prompts/${agent}.txt`), "utf8");

const map = `${folder}/map.md`;
const ticket = (file: string, title: string, type: string, rest: object = {}) => ({
  reference: `${folder}/issues/${file}.md`,
  title,
  type,
  ...rest,
});
const law = ticket("01-what-the-law-asks", "What does the law ask?", "research");
const wording = ticket("02-wording", "What does the mail say?", "grilling");
const form = ticket("03-form", "How does the form look?", "prototype");
const rhythm = ticket("04-rhythm", "How often is there a mail?", "grilling");
const measure = ticket("05-measure", "Count today's visitors", "task", { withoutUser: true });
const account = ticket("06-account", "Open an account with a mail provider", "task", { withoutUser: false });

const report = (agent: Agent, value: object) => agent.callTool("deliverer_report", value);

type Ticket = ReturnType<typeof ticket>;
type StageView = RunView["stages"][number];

// The agent of each route's first stage, a report of an agent that then ends its turn, and what the Run tab shows of Work
// the map.
const test = base.extend<{
  begin: (route: Route, first: string) => Promise<Agent>;
  chart: Agent;
  refine: Agent;
  // The agents of the map's first workable tickets.
  working: (...tickets: Ticket[]) => Promise<Agent[]>;
  finish: (agent: Agent, value: object) => Promise<void>;
  shown: () => StageView | undefined;
}>({
  // oxlint-disable-next-line no-empty-pattern -- Vitest insists on a destructured first argument.
  finish: async ({}, use) =>
    use(async (agent, value) => {
      expect(await report(agent, value)).toEqual(ACCEPTED);
      agent.endTurn();
    }),
  working: async ({ paseo, chart, finish }, use) =>
    use(async (...tickets) => {
      await finish(chart, { map, workable: tickets });
      return Promise.all(tickets.map(({ title }) => paseo.waitForAgent(title)));
    }),
  shown: async ({ paseo, workspaceId }, use) => {
    const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
    await use(() => events.at(-1)?.run?.stages.find(({ name }) => name === "Work the map"));
  },
  begin: async ({ paseo, workspaceId }, use) =>
    use(async (route, first) => {
      paseo.settings = settings({ default: fake, refine: { ...fake, model: "small" } });
      expect(await paseo.plugin.call(startRunRpc, { workspaceId, route, work })).toEqual({ reasons: [] });
      const files = [law, wording, form, rhythm, measure, account].map(({ reference }) => reference);
      commit(paseo.workspace(workspaceId).directory, `${folder}/briefing.md`, map, ...files);
      return paseo.waitForAgent(first);
    }),
  chart: async ({ begin }, use) => use(await begin("complex", "Chart")),
  refine: async ({ begin }, use) => use(await begin("simple", "Refine")),
});

test("a Complex run starts with Chart", async ({ paseo, workspaceId, chart }) => {
  expect(paseo.agents).toEqual([chart]);
  expect(chart.created).toMatchObject({
    background: true,
    labels: { "deliverer/run": workspaceId, "deliverer/stage": "chart" },
    prompt: promptOf("chart"),
  });
});

// The work turned out to be clear enough for one conversation.
test("Spec starts at once when Chart reports a briefing", async ({ paseo, chart }) => {
  expect(await report(chart, { briefing: `${folder}/briefing.md` })).toEqual(ACCEPTED);
  chart.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.created.prompt).toBe(promptOf("spec"));
  expect(paseo.agents).toEqual([chart, spec]);
});

test("Trim starts with the spec on the Complex route too", async ({ paseo, workspaceId, chart, finish }) => {
  const spec = `${folder}/spec.md`;
  commit(paseo.workspace(workspaceId).directory, spec);
  paseo.settings = settings({ default: fake, trim: { ...fake, model: "small", thinking: "high" } });
  await finish(chart, { map, workable: [] });
  await finish(await paseo.waitForAgent("Map agent"), { complete: true });
  await finish(await paseo.waitForAgent("Spec"), { spec });
  expect((await paseo.waitForAgent("Trim")).created.prompt).toBe(promptOf("trim"));
});

// Time for an agent that must not start.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 50));

// The titles of all agents after Chart's, in the order they were started, once nothing more happens.
async function started(paseo: Paseo): Promise<(string | null | undefined)[]> {
  await aWhile();
  return paseo.agents.slice(1).map(({ created }) => created.title);
}

const closed = (...workable: Ticket[]) => ({ outcome: "closed", workable });
const parallel = (cap: number) => ({ rows: { default: fake }, parallelConversations: cap });

const titles = (...tickets: { title: string }[]) => tickets.map(({ title }) => title);

test("a workable ticket gets an agent of its own once Chart has finished", async ({
  paseo,
  workspaceId,
  chart,
  shown,
}) => {
  paseo.settings = settings({ default: { ...fake, model: "small" }, mapTicket: fake });
  expect(await report(chart, { map, workable: [law] })).toEqual(ACCEPTED);
  expect(await started(paseo)).toEqual([]);

  chart.endTurn();
  const agent = await paseo.waitForAgent(law.title);
  expect(agent.created).toMatchObject({
    background: true,
    labels: { "deliverer/run": workspaceId, "deliverer/stage": "workTheMap", "deliverer/ticket": law.reference },
    config: { provider: "fake/large", modeId: "auto" },
    prompt: promptOf("ticket-agent"),
  });
  const { reference, title, type } = law;
  await expect.poll(shown).toMatchObject({
    state: "running",
    agents: [{ id: agent.id, name: title, ticketType: type, startedWith: `${reference}: ${title}\n${map}` }],
    waitingTickets: [],
  });
});

// Two conversations at a time, unless the settings say otherwise.
test("tickets that need the human wait for room in the order reported, and the others do not", async ({
  paseo,
  chart,
  finish,
  shown,
}) => {
  await finish(chart, { map, workable: [wording, law, form, rhythm, measure, account] });
  expect(await started(paseo)).toEqual(titles(wording, law, form, measure));
  expect(shown()?.waitingTickets).toEqual(
    [rhythm, account].map(({ reference, title, type }) => ({ reference, title, type })),
  );

  await finish(await paseo.waitForAgent(measure.title), closed());
  expect(await started(paseo)).toHaveLength(4);
  await finish(await paseo.waitForAgent(form.title), closed());
  expect((await started(paseo)).slice(4)).toEqual(titles(rhythm));
  expect(shown()?.waitingTickets).toMatchObject([{ title: account.title }]);
});

// The human may be away for hours, and would come back to one conversation more.
test("a ticket keeps its place while a question is open and between two turns", async ({ paseo, chart, finish }) => {
  paseo.settings = parallel(1);
  await finish(chart, { map, workable: [wording, form] });
  const agent = await paseo.waitForAgent(wording.title);
  await agent.callTool("deliverer_ask", { questions: [{ title: "Tone?", body: "Which one?", recommended: "Formal" }] });
  agent.endTurn();
  expect(await started(paseo)).toEqual(titles(wording));
  await agent.callTool("deliverer_ask", { questions: [] });
  await finish(agent, closed());
  expect(await started(paseo)).toEqual(titles(wording, form));
});

test("a lower cap stops nobody, and holds the next ticket back", async ({ paseo, working, finish }) => {
  const [first, second] = await working(wording, form);
  paseo.settings = parallel(1);
  await finish(first!, closed(rhythm));
  expect(await started(paseo)).toEqual(titles(wording, form));
  await finish(second!, closed());
  expect(await started(paseo)).toEqual(titles(wording, form, rhythm));
});

test("a higher cap starts waiting tickets at once", async ({ paseo, chart, finish }) => {
  await finish(chart, { map, workable: [wording, form, rhythm, account] });
  expect(await started(paseo)).toHaveLength(2);
  paseo.settings = parallel(3);
  expect(await started(paseo)).toEqual(titles(wording, form, rhythm));
});

// Every agent reports all tickets that are workable, not only those it unblocked.
test("a ticket that already waits or is being worked doesn't start again", async ({ paseo, chart, finish, shown }) => {
  await finish(chart, { map, workable: [law, wording, form, rhythm, rhythm] });
  await finish(await paseo.waitForAgent(law.title), closed(wording, rhythm));
  expect(await started(paseo)).toEqual(titles(law, wording, form));
  expect(shown()?.waitingTickets).toMatchObject([{ title: rhythm.title }]);
  expect(shown()?.waitingTickets).toHaveLength(1);
});

for (const outcome of [{ outcome: "closed" }, { outcome: "handed back", reason: "The mail has to be written first" }]) {
  test(`a ticket reported again after it was ${outcome.outcome} starts with a fresh agent`, async ({
    paseo,
    working,
    finish,
  }) => {
    const [first, second] = await working(form, wording);
    await finish(first!, { ...outcome, workable: [] });
    await finish(second!, closed(form));
    expect(await started(paseo)).toEqual(titles(form, wording, form));
    expect(paseo.agents.at(-1)?.created.prompt).toBe(first?.created.prompt);
  });
}

test("a ticket that its agent closed doesn't start again when an agent that named it before ends its turn later", async ({
  paseo,
  working,
  finish,
}) => {
  const [first, second, third] = await working(form, wording, law);
  expect(await report(second!, closed(form, measure))).toEqual(ACCEPTED);
  await finish(first!, closed());
  second!.endTurn();
  expect(await started(paseo)).toEqual(titles(form, wording, law, measure));

  // It was opened again since.
  await finish(third!, closed(form));
  expect(await started(paseo)).toEqual(titles(form, wording, law, measure, form));
});

// It would be handed back for the same reason again and again, without anybody hearing of it.
test("an agent that hands its ticket back doesn't start it again itself", async ({ paseo, working, finish }) => {
  const [agent] = await working(form);
  await finish(agent!, { outcome: "handed back", reason: "Nobody can judge this yet", workable: [form, wording] });
  expect(await started(paseo)).toEqual(titles(form, wording));
});

test("while a ticket agent has failed nothing new starts, and the others go on and report", async ({
  paseo,
  working,
  finish,
  shown,
}) => {
  const [failed, other] = await working(law, wording);
  failed!.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await finish(other!, closed(form, measure));
  expect(await started(paseo)).toEqual(titles(law, wording));
  expect(shown()).toMatchObject({
    state: "failed",
    agents: [{ state: "failed" }, { state: "finished" }],
    waitingTickets: [{ title: form.title }, { title: measure.title }],
  });

  // The human writes to it, and it goes on.
  await failed!.hear("Go on");
  expect(await started(paseo)).toEqual(titles(law, wording, form, measure));
});

// An archived agent counts as failed, and nothing but news from Paseo tells that it is back.
test("nothing new starts while a ticket agent is archived", async ({ paseo, working, finish }) => {
  const [archived, other] = await working(law, wording);
  archived!.archive();
  await finish(other!, closed(form));
  expect(await started(paseo)).toEqual(titles(law, wording));
  archived!.unarchive();
  expect(await started(paseo)).toEqual(titles(law, wording, form));
});

// A provider has withdrawn the model, for example. One failed agent says it as well as five.
test("only one ticket fails when the Map ticket row no longer works", async ({ paseo, chart, finish, shown }) => {
  paseo.settings = settings({ default: fake, mapTicket: { ...fake, model: "fable" } });
  await finish(chart, { map, workable: [law, wording, form] });
  expect(await started(paseo)).toEqual([]);
  expect(shown()).toMatchObject({
    state: "failed",
    agents: [{ created: false, failure: [{ title: "Map ticket: this model is no longer offered", inSettings: true }] }],
    waitingTickets: [{ title: wording.title }, { title: form.title }],
  });
});

// Both have looked up the same workable tickets.
test("two reports at the same moment lose nothing and start nothing twice", async ({ paseo, working, shown }) => {
  const [first, second] = await working(law, measure);
  const reports = [report(first!, closed(wording, form)), report(second!, closed(form, rhythm, account))];
  expect(await Promise.all(reports)).toEqual([ACCEPTED, ACCEPTED]);
  first!.endTurn();
  second!.endTurn();
  expect(await started(paseo)).toEqual(titles(law, measure, wording, form));
  expect(shown()?.waitingTickets?.map(({ title }) => title)).toEqual(titles(rhythm, account));
});

// The badge adds up their questions, and a notification has to say which ticket it is about.
test("several ticket agents call the human, each by its ticket", async ({ paseo, working }) => {
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  const [first, second] = await working(wording, form);
  const question = { title: "Which one?", body: "Decide this", recommended: "The first" };
  await first!.callTool("deliverer_ask", { questions: [question] });
  await second!.callTool("deliverer_ask", { questions: [question, question] });
  first!.endTurn();
  second!.endTurn();
  await expect
    .poll(() => paseo.notifications.map(({ title }) => title))
    .toEqual([`${wording.title} · 1 question`, `${form.title} · 2 questions`]);
  expect(events.at(-1)?.runs).toMatchObject([{ stage: "Work the map", state: "waiting", questions: 3 }]);
});

// They share the worktree, so the files can be another agent's.
test("child agents of a ticket agent take the Map ticket row, and belong to its ticket", async ({
  paseo,
  working,
  shown,
}) => {
  const [first, second] = await working(law, measure);
  if (!first || !second) throw new Error("Not every ticket has an agent");
  paseo.settings = settings({ default: fake, mapTicket: { ...fake, model: "small" } });
  await expect(first.createChild({ title: "Read the law", provider: "fake/large" })).rejects.toThrow("`fake/small`");
  const child = await first.createChild({ title: "Read the law", provider: "fake/small" });
  await second.createChild({ title: "Read the logs", provider: "fake/small" });
  await child.askPermission({ kind: "tool", name: "WebFetch" });
  await expect.poll(shown).toMatchObject({
    state: "waiting",
    agents: [
      { name: law.title, state: "waiting", children: [{ name: "Read the law", state: "waiting" }] },
      { name: measure.title, state: "running", children: [{ name: "Read the logs", state: "running" }] },
    ],
  });
  await expect.poll(() => paseo.notifications).toMatchObject([{ title: `${law.title} needs a permission` }]);
});

test("uncommitted files refuse no report on Work the map", async ({ paseo, workspaceId, chart, finish }) => {
  const { directory } = paseo.workspace(workspaceId);
  write(directory, "CONTEXT.md");
  expect(await report(chart, { map, workable: [law] })).toMatchObject({
    isError: true,
    text: expect.stringContaining("Not accepted yet: these files are not committed: CONTEXT.md."),
  });
  await finish(chart, { map, workable: [law] });
  await finish(await paseo.waitForAgent(law.title), closed());
});

// What the agent reads when nothing was handed back.
const promptWithoutTickets = promptOf("map-agent").replace(
  /(Tickets that were handed back:)\n\n(- .*\n)+/,
  "$1 none\n",
);

const mapAgents = ({ agents }: Paseo) => agents.filter(({ created }) => created.title === "Map agent");

test("a map agent starts when Chart has reported no workable ticket", async ({
  paseo,
  workspaceId,
  chart,
  finish,
  shown,
}) => {
  paseo.settings = settings({ default: { ...fake, model: "small" }, mapTicket: fake });
  await finish(chart, { map, workable: [] });
  const agent = await paseo.waitForAgent("Map agent");
  expect(agent.created).toMatchObject({
    background: true,
    config: { provider: "fake/large", modeId: "auto" },
    prompt: promptWithoutTickets,
  });
  expect(agent.created.labels).toEqual({ "deliverer/run": workspaceId, "deliverer/stage": "workTheMap" });
  await expect.poll(shown).toMatchObject({ state: "running", agents: [{ name: "Map agent", startedWith: map }] });
});

// "Handed back" says why, so that the map agent can ask the human about it.
test("a map agent hears which tickets were handed back, and why", async ({ paseo, working, finish, shown }) => {
  const [first, second, third] = await working(form, law, account);
  await finish(first!, { outcome: "handed back", reason: "Nobody can judge this yet", workable: [] });
  await finish(second!, closed());
  expect(mapAgents(paseo)).toEqual([]);
  await finish(third!, { outcome: "handed back", reason: "Only the user can sign the contract", workable: [] });
  const agent = await paseo.waitForAgent("Map agent");
  expect(agent.created.prompt).toBe(promptOf("map-agent"));
  await expect
    .poll(() => shown()?.agents.at(-1)?.startedWith)
    .toBe(`${map}\nHanded back: ${form.reference}: ${form.title}\nHanded back: ${account.reference}: ${account.title}`);
});

test("only a complete map starts Spec, and each round of tickets ends with a fresh map agent", async ({
  paseo,
  working,
  finish,
  shown,
}) => {
  const [first] = await working(form);
  await finish(first!, { outcome: "handed back", reason: "Nobody can judge this yet", workable: [] });
  await finish(await paseo.waitForAgent("Map agent"), { workable: [law, measure] });
  expect(await started(paseo)).toEqual([form.title, "Map agent", law.title, measure.title]);

  await finish(paseo.agents.at(-1)!, closed());
  await finish(paseo.agents.at(-2)!, { outcome: "handed back", reason: "The site is down", workable: [] });
  expect((await started(paseo)).slice(4)).toEqual(["Map agent"]);
  // The first ticket was settled in the round before. A real Claude asked the human about such a ticket again.
  expect(paseo.agents.at(-1)?.created.prompt).toContain(
    `Tickets that were handed back:\n\n- ${law.reference} (${law.title}): The site is down\n\n## The user`,
  );
  expect(shown()).toMatchObject({ state: "running", waitingTickets: [] });
  // What it started with stays, whatever became of the tickets since.
  expect(shown()?.agents[1]?.startedWith).toContain(`Handed back: ${form.reference}`);

  await finish(paseo.agents.at(-1)!, { complete: true });
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.created.prompt).toBe(promptOf("spec").replaceAll(`${folder}/briefing.md`, map));
  expect(await started(paseo)).toHaveLength(6);
  expect(shown()?.state).toBe("finished");
});

// Both ends start the look for what comes next.
test("two last tickets that end at the same moment start one map agent", async ({ paseo, working }) => {
  const agents = await working(law, measure);
  await Promise.all(agents.map((agent) => report(agent, closed())));
  expect(mapAgents(paseo)).toEqual([]);
  for (const agent of agents) agent.endTurn();
  expect(await started(paseo)).toEqual([law.title, measure.title, "Map agent"]);
});

test("a failed ticket agent holds the map agent back", async ({ paseo, working, finish }) => {
  const [failed, other] = await working(law, wording);
  failed!.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await finish(other!, closed());
  expect(await started(paseo)).toEqual(titles(law, wording));
  await failed!.hear("Go on");
  await finish(failed!, closed());
  expect(await started(paseo)).toEqual([law.title, wording.title, "Map agent"]);
});

test("the map agent fails when the Map ticket row no longer works", async ({ paseo, chart, finish, shown }) => {
  paseo.settings = settings({ default: fake, mapTicket: { ...fake, model: "fable" } });
  await finish(chart, { map, workable: [] });
  expect(await started(paseo)).toEqual([]);
  expect(shown()).toMatchObject({ state: "failed", agents: [{ name: "Map agent", created: false }] });
  expect(shown()?.agents).toHaveLength(1);
});

test("a map agent calls the human by its own name", async ({ paseo, chart, finish }) => {
  await finish(chart, { map, workable: [] });
  const agent = await paseo.waitForAgent("Map agent");
  await agent.callTool("deliverer_ask", { questions: [{ title: "Fog?", body: "Is any left?", recommended: "No" }] });
  agent.endTurn();
  await expect.poll(() => paseo.notifications).toMatchObject([{ title: "Map agent · 1 question" }]);
});

test("a reload of the plugin starts no second map agent, and the first one goes on", async ({
  paseo,
  chart,
  finish,
}) => {
  await finish(chart, { map, workable: [] });
  const agent = await paseo.waitForAgent("Map agent");
  await paseo.reloadPlugin();
  await finish(agent, { workable: [law] });
  expect(await started(paseo)).toEqual(["Map agent", law.title]);
});

test("waiting tickets survive a reload of the plugin", async ({ paseo, finish, chart }) => {
  await finish(chart, { map, workable: [wording, form, rhythm] });
  const agent = await paseo.waitForAgent(form.title);
  await paseo.reloadPlugin();
  await finish(agent, closed());
  expect(await started(paseo)).toEqual(titles(wording, form, rhythm));
});

test("a cap that was raised while the plugin was not running counts at its start", async ({ paseo, chart, finish }) => {
  await finish(chart, { map, workable: [wording, form, rhythm] });
  expect(await started(paseo)).toHaveLength(2);
  await paseo.stopPlugin();
  paseo.settings = parallel(3);
  await paseo.startPlugin();
  await expect.poll(() => started(paseo)).toEqual(titles(wording, form, rhythm));
});

// Paseo refuses an agent whose title is longer than 200 characters.
test("a ticket with a long title starts", async ({ paseo, chart, finish }) => {
  const title = "Why? ".repeat(60);
  await finish(chart, { map, workable: [{ ...law, title }] });
  expect(await started(paseo)).toEqual([title.slice(0, 200)]);
});

// The work turned out to have more open questions than one conversation can settle.
test("a map that Refine reports is worked ticket by ticket, and Spec follows once it is complete", async ({
  paseo,
  workspaceId,
  refine,
  finish,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const outline = () => events.at(-1)?.run?.stages.map(({ name }) => name);
  expect(outline()).toEqual(["Refine", "Spec", "Trim", "Tickets", "Implement", "PR"]);

  await finish(refine, { map, workable: [law, wording] });
  const agents = await Promise.all([law, wording].map(({ title }) => paseo.waitForAgent(title)));
  expect(agents[0]?.created.prompt).toContain(`Work through the map ${map}, with this ticket: ${law.reference}`);
  const withMap = ["Refine", "Work the map", "Spec", "Trim", "Tickets", "Implement", "PR"];
  expect(outline()).toEqual(withMap);

  for (const agent of agents) await finish(agent, closed());
  await finish(await paseo.waitForAgent("Map agent"), { complete: true });
  const spec = await paseo.waitForAgent("Spec");
  expect(spec.created.prompt).toBe(promptOf("spec").replaceAll(`${folder}/briefing.md`, map));
  expect(await started(paseo)).toEqual([law.title, wording.title, "Map agent", "Spec"]);
  expect(outline()).toEqual(withMap);
});

test("a map agent starts when Refine has reported no workable ticket", async ({ paseo, refine, finish, shown }) => {
  await finish(refine, { map, workable: [] });
  expect((await paseo.waitForAgent("Map agent")).created.prompt).toBe(promptWithoutTickets);
  expect(await started(paseo)).toEqual(["Map agent"]);
  expect(shown()).toMatchObject({ state: "running", agents: [{ name: "Map agent" }] });
});

const noTickets = "Give `map` and `workable`, or `briefing` where there is no map, and not both.";

test.for([
  ["complex", "Chart"],
  ["simple", "Refine"],
] as const)(
  "on the %s route, %s reports a map with its workable tickets, or a briefing",
  async ([route, first], { begin }) => {
    const agent = await begin(route, first);
    expect(agent.describeInput("deliverer_report")).toEqual(["map", "workable", "briefing"]);
    const briefing = `${folder}/briefing.md`;
    const refusals: [object, string][] = [
      [{}, noTickets],
      [{ map, workable: [], briefing }, noTickets],
      [{ map }, "`map` and `workable` go together."],
      [{ briefing, workable: [law] }, "`map` and `workable` go together."],
      [{ map, workable: [{ ...account, withoutUser: undefined }] }, "Say with `withoutUser`"],
      [{ map, workable: [{ ...law, type: "decision" }] }, "Invalid"],
      [
        { map: `${folder}/plan.md`, workable: [law] },
        `Not accepted: ${folder}/plan.md does not exist in this worktree.`,
      ],
      [{ map, workable: [{ ...law, reference: "01" }] }, 'Not accepted: "01" is not the full web address of an issue'],
    ];
    for (const [value, why] of refusals) {
      expect(await report(agent, value)).toEqual({ isError: true, text: expect.stringContaining(why) });
    }
    expect(await report(agent, { map, workable: [] })).toEqual(ACCEPTED);
  },
);

test("a ticket agent reports what became of its ticket, and every workable one", async ({ working }) => {
  const [agent] = await working(law);
  expect(agent?.describeInput("deliverer_report")).toEqual(["outcome", "reason", "workable"]);
  const refusals: [object, string][] = [
    [{ outcome: "closed" }, "workable"],
    [{ outcome: "open", workable: [] }, "outcome"],
    [{ outcome: "handed back", workable: [] }, "Give the `reason` why you hand your ticket back."],
    [{ outcome: "handed back", reason: " ", workable: [] }, "reason"],
    [closed({ ...form, reference: `${folder}/issues/09.md` }), `Not accepted: ${folder}/issues/09.md does not exist`],
  ];
  for (const [value, why] of refusals) {
    expect(await report(agent!, value)).toEqual({ isError: true, text: expect.stringContaining(why) });
  }
  expect(await report(agent!, closed(form))).toEqual(ACCEPTED);
  expect(await report(agent!, closed(form))).toEqual({ text: "This was already accepted. End your turn." });
  expect(await report(agent!, closed())).toEqual({
    isError: true,
    text: expect.stringContaining(`this stage already reported closed, ${form.reference} and the run has moved on.`),
  });
});

test("a stopped run starts none of the tickets that wait, and Work the map shows as stopped", async ({
  paseo,
  workspaceId,
  working,
  finish,
  shown,
}) => {
  const [first, second] = await working(law, wording);
  await finish(first!, { outcome: "closed", workable: [] });
  await report(second!, { outcome: "closed", workable: [measure] });
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(shown).toMatchObject({
    state: "stopped",
    agents: [{ state: "finished" }, { state: "finished" }],
    waitingTickets: [{ title: measure.title }],
  });
  // The human changes the cap, for example.
  paseo.settings = settings({ default: fake });
  await aWhile();
  expect(paseo.agents).toHaveLength(3);

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.waitForAgent(measure.title);
});

test("a stopped run starts no map agent", async ({ paseo, workspaceId, working }) => {
  const [first] = await working(law);
  await report(first!, { outcome: "closed", workable: [] });
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => first!.isInTurn).toBe(false);
  await aWhile();
  await paseo.reloadPlugin();
  await aWhile();
  expect(paseo.agents).toHaveLength(2);

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.waitForAgent("Map agent");
  expect(paseo.agents).toHaveLength(3);
});

test("Continue lets a failed ticket agent go on, and then the tickets start that waited for it", async ({
  paseo,
  workspaceId,
  working,
  finish,
  shown,
}) => {
  const [first, second] = await working(law, wording);
  first!.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await finish(second!, closed(measure));
  expect(await started(paseo)).toEqual(titles(law, wording));
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.waitForAgent(measure.title);
  await expect.poll(() => first!.messages).toHaveLength(1);
  expect(shown()).toMatchObject({ state: "running" });
});

test("a map agent reports that the map is complete, or at least one workable ticket", async ({
  paseo,
  chart,
  finish,
}) => {
  await finish(chart, { map, workable: [] });
  const agent = await paseo.waitForAgent("Map agent");
  expect(agent.describeInput("deliverer_report")).toEqual(["complete", "workable"]);
  const either = "Give `complete` if the map is complete, otherwise the `workable` tickets, and not both.";
  const refusals: [object, string][] = [
    [{}, either],
    [{ workable: [] }, either],
    [{ complete: false }, either],
    [{ complete: true, workable: [law] }, either],
    [{ workable: [{ ...law, reference: "01" }] }, 'Not accepted: "01" is not the full web address of an issue'],
  ];
  for (const [value, why] of refusals) {
    expect(await report(agent, value)).toEqual({ isError: true, text: expect.stringContaining(why) });
  }
  expect(await report(agent, { complete: true, workable: [] })).toEqual(ACCEPTED);
  expect(await report(agent, { workable: [law] })).toEqual({
    isError: true,
    text: expect.stringContaining("this stage already reported that the map is complete and the run has moved on."),
  });
});

test("a finished Complex run links its map", async ({ paseo, workspaceId, chart, finish }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const pr = "https://github.com/slamdev/newsletter/pull/9";
  await finish(chart, { map, workable: [] });
  const [spec, tickets] = [law.reference, [{ reference: form.reference, title: form.title }]];
  const reports = {
    "Map agent": { complete: true },
    Spec: { spec },
    Trim: { spec },
    Tickets: { tickets },
    Implement: { pr },
    PR: { pr },
  };
  for (const [name, value] of Object.entries(reports)) await finish(await paseo.waitForAgent(name), value);
  await expect.poll(() => events.at(-1)?.run?.summary).toMatchObject({ map, briefing: null, spec, pr });
  expect(events.at(-1)?.run?.stages.map(({ state }) => state)).toEqual(Array(7).fill("finished"));
});

test("a ticket that was closed while the plugin was not running is followed by one map agent", async ({
  paseo,
  working,
}) => {
  const [agent] = await working(law);
  await report(agent as Agent, closed());
  await paseo.reloadPlugin(() => agent?.endTurn());
  await expect.poll(() => started(paseo)).toEqual([law.title, "Map agent"]);
  await paseo.reloadPlugin();
  await new Promise((resolve) => setTimeout(resolve, 800));
  expect(await started(paseo)).toEqual([law.title, "Map agent"]);
});

test("a workspace that two ticket agents share is cleared once both have finished", async ({
  paseo,
  working,
  finish,
}) => {
  const [first, second] = await working(law, measure);
  const workspace = first!.createWorkspace("numbers");
  await first!.createChild({ title: "Read", provider: "fake/large", workspaceId: workspace.id });
  const child = await second!.createChild({ title: "Count", provider: "fake/large", workspaceId: workspace.id });
  await finish(first!, closed());
  await aWhile();
  await aWhile();
  expect(paseo.workspaces).toContain(workspace);
  expect(child.isInTurn).toBe(true);
  await finish(second!, closed());
  await expect.poll(() => paseo.workspaces).not.toContain(workspace);
});
