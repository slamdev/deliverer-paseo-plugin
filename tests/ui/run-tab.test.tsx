import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { type AgentView, type RunView, runSubscription, type SkillsView, type Summary } from "../../shared/run";
import { loadClientPart, submit } from "./client-part";
import { noPaseo, panelProps, renderInPaseo, surfaceProps } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

const work = "Visitors leave their address to get the newsletter";
const refine: AgentView = {
  id: "agent-1",
  name: "Refine",
  state: "running",
  failure: [],
  startedWith: work,
  skills: triedSkills,
  created: true,
  round: null,
  sentRounds: [],
  children: [],
};

function run(...agents: RunView["stages"][number]["agents"]): RunView {
  const later = (["Spec", "Trim", "Tickets", "Implement", "Settle", "PR"] as const).map((name) => ({
    name,
    state: "not started" as const,
    agents: [],
  }));
  return {
    work,
    stages: [{ name: "Refine", state: agents[0]?.state ?? "not started", agents }, ...later],
    summary: null,
  };
}

let client: ReturnType<typeof loadClientPart>;
let server: Subscriptions;
let workspaceId: string;
let tests = 0;

beforeEach(() => {
  server = new Subscriptions();
  client = loadClientPart(server);
  // The plugin remembers a start for its workspace, also from one test to the next.
  workspaceId = `workspace-${++tests}`;
});

type Answer = (method: string, input: unknown) => Promise<unknown>;

function openRunTab(answer: Answer = () => Promise.reject(new Error("The tab makes no calls")), compact = false) {
  const RunTab = client.panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  renderInPaseo(
    <RunTab {...panelProps} layout={{ ...panelProps.layout, compact }} workspaceId={workspaceId} />,
    answer,
    noPaseo,
    server,
  );
}

const deliver = (args: string, rpc: (...call: unknown[]) => Promise<unknown>) =>
  submit(client.commands.get("deliver"), args, workspaceId, rpc as never);

// Paseo refuses the command with an attachment, and the human reads this before.
test("the / menu says where files go", () => {
  expect(client.commands.get("deliver")?.description).toContain("Attach files in Refine's chat, once it has started");
});

// The command opens the tab before the server has answered, and the run then takes its place.
test("shows that Refine is starting with the typed work, and then the run", async () => {
  const start = vi.fn(async () => ({ reasons: [] }));
  expect(deliver(`${work}\n\n- also on phones`, start)).toHaveBeenCalledWith({ panelId: "run" });
  openRunTab();
  expect(screen.getByText("Starting Refine…")).toBeTruthy();
  expect(screen.getByText(/also on phones/)).toBeTruthy();
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "run.start" }), {
    workspaceId,
    work: `${work}\n\n- also on phones`,
  });
  server.send(runSubscription, { run: null });
  expect(screen.getByText("Starting Refine…")).toBeTruthy();

  server.send(runSubscription, { run: run({ ...refine, created: false }) });
  expect(screen.getByText("Starting Refine…")).toBeTruthy();
  expect(screen.queryByLabelText("Chat of agent-1")).toBeNull();

  server.send(runSubscription, { run: run(refine) });
  expect(screen.queryByText("Starting Refine…")).toBeNull();
  expect(screen.getByLabelText("Chat of agent-1")).toBeTruthy();
});

// Also those that have not started, so that the human sees what is still to come.
test("lists the stages that the server sends beside the chat of Refine's agent", async () => {
  server.send(runSubscription, { run: run(refine) });
  openRunTab();
  expect(await screen.findByLabelText("Chat of agent-1")).toBeTruthy();
  expect(outline()).toEqual([
    expect.stringMatching(/^Refinerunning/),
    "Specnot started",
    "Trimnot started",
    "Ticketsnot started",
    "Implementnot started",
    "Settlenot started",
    "PRnot started",
  ]);
  // Only the full one takes attachments.
  expect(screen.getByLabelText("Full message box").getAttribute("placeholder")).toBe("Message Refine");
  expect(server.inputs(runSubscription)).toEqual([{ workspaceId }]);
});

const headings = () =>
  within(screen.getByRole("group", { name: "Run outline" }))
    .getAllByRole("heading")
    .map(({ textContent }) => textContent);

// The headings of phases and the names of stages, from top to bottom.
const phasesAndStages = () =>
  within(screen.getByRole("group", { name: "Run outline" }))
    .getAllByText(/^(Plan|Build|Ship|Refine|Work the map|Spec|Trim|Tickets|Implement|Settle|Review|PR|Merge|Rollout)$/)
    .map(({ textContent }) => textContent);

const withStages = (...names: RunView["stages"][number]["name"][]): RunView => ({
  work,
  stages: [
    { name: "Refine", state: "running", agents: [refine] },
    ...names.map((name) => ({ name, state: "not started" as const, agents: [] })),
  ],
  summary: null,
});

for (const [view, compact] of [
  ["beside the chat", false],
  ["on a phone", true],
] as const) {
  test(`${view}, the outline has the stages of each phase under its name`, async () => {
    const plan = ["Work the map", "Spec", "Trim", "Tickets"] as const;
    const later = [...plan, "Implement", "Settle", "Review", "PR", "Merge", "Rollout"] as const;
    server.send(runSubscription, { run: withStages(...later) });
    openRunTab(undefined, compact);
    await screen.findByLabelText("Chat of agent-1");
    if (compact) fireEvent.click(screen.getByRole("button", { name: "Back to the run" }));
    expect(headings()).toEqual(["Plan", "Build", "Ship"]);
    expect(phasesAndStages()).toEqual([
      "Plan",
      "Refine",
      "Work the map",
      "Spec",
      "Trim",
      "Tickets",
      "Build",
      "Implement",
      "Settle",
      "Review",
      "PR",
      "Ship",
      "Merge",
      "Rollout",
    ]);
  });
}

// Without a forge, the server sends no stage of Ship.
test("a phase without a stage has no heading", async () => {
  server.send(runSubscription, { run: withStages("Spec", "Trim", "Tickets", "Implement", "Settle", "PR") });
  openRunTab();
  await screen.findByLabelText("Chat of agent-1");
  expect(headings()).toEqual(["Plan", "Build"]);
});

// A list may hold only list items, so a phase's heading stands outside its list.
test("the outline has a list for each phase, named by it and with its stages alone", async () => {
  server.send(runSubscription, { run: withStages("Spec", "Implement", "PR", "Merge", "Rollout") });
  openRunTab();
  const runOutline = within(await screen.findByRole("group", { name: "Run outline" }));
  expect(runOutline.getAllByRole("list")).toHaveLength(3);
  for (const [phase, stages] of [
    ["Plan", [/^Refine/, /^Spec/]],
    ["Build", [/^Implement/, /^PR/]],
    ["Ship", [/^Merge/, /^Rollout/]],
  ] as const) {
    const list = runOutline.getByRole("list", { name: phase });
    expect([...list.children]).toEqual(within(list).getAllByRole("listitem"));
    expect([...list.children].map(({ textContent }) => textContent)).toEqual(
      stages.map((name) => expect.stringMatching(name)),
    );
    expect(runOutline.getByRole("heading", { name: phase, level: 2 })).toBeTruthy();
  }
});

// An update between two stages, or an agent that started before one, makes them differ.
test("names for each stage the skills it used", async () => {
  const sendSpecWith = (skills: SkillsView) => {
    const spec: RunView["stages"][number] = {
      name: "Spec",
      state: "running",
      agents: [{ ...refine, id: "agent-2", name: "Spec", skills }],
    };
    server.send(runSubscription, { run: { work, stages: run(refine).stages.with(1, spec), summary: null } });
  };
  sendSpecWith({ from: "tried", commit: "f".repeat(40), date: "2027-01-02" });
  openRunTab();
  await screen.findByRole("group", { name: "Run outline" });
  expect(outline().slice(0, 2)).toEqual(["Refinerunning0123456 · 2026-12-24", "Specrunningfffffff · 2027-01-02"]);

  sendSpecWith({ from: "directory", directory: "/home/ada/skills" });
  expect(outline()[1]).toBe("Specrunning/home/ada/skills · not tried");
});

// The report ends Refine's part, and nothing has to be pressed.
test("moves on to Spec when Refine has reported", async () => {
  const spec = { ...refine, id: "agent-2", name: "Spec", startedWith: ".scratch/newsletter/briefing.md" };
  const moved = (agent: typeof spec): RunView => {
    const { stages } = run({ ...refine, state: "finished" });
    return { work, stages: stages.with(1, { name: "Spec", state: agent.state, agents: [agent] }), summary: null };
  };
  server.send(runSubscription, { run: run(refine) });
  openRunTab();
  expect(await screen.findByLabelText("Chat of agent-1")).toBeTruthy();

  server.send(runSubscription, { run: moved({ ...spec, created: false }) });
  expect(screen.getByText("Starting Spec…")).toBeTruthy();
  expect(screen.getByText(".scratch/newsletter/briefing.md")).toBeTruthy();
  expect(screen.queryByLabelText("Chat of agent-1")).toBeNull();

  server.send(runSubscription, { run: moved(spec) });
  expect(screen.getByLabelText("Chat of agent-2")).toBeTruthy();
  expect(screen.getByPlaceholderText("Message Spec")).toBeTruthy();
});

const forge = "https://github.com/slamdev/newsletter";

function finished(summary: Partial<Summary>): RunView {
  const stages = run(refine).stages.map(({ name }, index) => ({
    name,
    state: "finished" as const,
    agents: [{ ...refine, name, state: "finished" as const, id: `agent-${index + 1}` }],
  }));
  const produced = {
    root: "/home/ada/newsletter",
    ending: null,
    pr: null,
    branch: null,
    briefing: null,
    map: null,
    spec: "",
    tickets: [],
  };
  return { work, stages, summary: { ...produced, ...summary } };
}

const links = () => screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);

// Everything can be looked up without reading chats, and there is nothing left to do but to talk.
test("a finished run has a summary with links above its outline and chat, and no controls", async () => {
  const tickets = [
    { reference: `${forge}/issues/3`, title: "Visitors sign up" },
    { reference: `${forge}/issues/4`, title: "[Admin] `leave` *again*" },
  ];
  const produced = {
    ending: "shipped" as const,
    pr: `${forge}/pull/5`,
    briefing: `${forge}/issues/1`,
    spec: `${forge}/issues/2`,
    tickets,
  };
  server.send(runSubscription, { run: finished(produced) });
  openRunTab();
  expect(await screen.findByText("Shipped")).toBeTruthy();
  expect(links()).toEqual([
    [`${forge}/pull/5`, `${forge}/pull/5`],
    [`${forge}/issues/1`, `${forge}/issues/1`],
    [`${forge}/issues/2`, `${forge}/issues/2`],
    ["Visitors sign up", `${forge}/issues/3`],
    ["[Admin] `leave` *again*", `${forge}/issues/4`],
  ]);
  expect(screen.queryByText(/Branch/)).toBeNull();
  expect(screen.getByRole("group", { name: "Run outline" })).toBeTruthy();
  expect(screen.getByLabelText("Chat of agent-7")).toBeTruthy();
  expect(screen.getByPlaceholderText("Message PR")).toBeTruthy();
  // Only those that open a stage's chat.
  expect(screen.queryAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(
    ["Refine", "Spec", "Trim", "Tickets", "Implement", "Settle", "PR"].map((name) => `${name}, finished`),
  );
});

// Without a forge there is no PR, and the issues are files.
test("the summary of a run without a forge names the branch and links files", async () => {
  const folder = ".scratch/news letter";
  const tickets = [{ reference: `${folder}/issues/01-sign-up.md`, title: "Visitors sign up" }];
  const produced = { branch: "news_letter_2", briefing: `${folder}/briefing.md`, spec: `${folder}/spec.md`, tickets };
  server.send(runSubscription, { run: finished(produced) });
  openRunTab();
  expect(await screen.findByText(/Branch.*news_letter_2/)).toBeTruthy();
  expect(links()).toEqual([
    [`${folder}/briefing.md`, `/home/ada/newsletter/${folder}/briefing.md`],
    [`${folder}/spec.md`, `/home/ada/newsletter/${folder}/spec.md`],
    ["Visitors sign up", `/home/ada/newsletter/${folder}/issues/01-sign-up.md`],
  ]);
});

const { statusSuccess, statusWarning, statusDanger, foregroundMuted } = surfaceProps.theme.colors;

// How each run ended, without opening a chat.
test.each<{ ending: Summary["ending"]; title: string; icon: string; color: string }>([
  { ending: "shipped", title: "Shipped", icon: "CircleCheck", color: statusSuccess },
  { ending: "closed", title: "PR closed", icon: "CircleMinus", color: foregroundMuted },
  { ending: "unverified", title: "Merged, rollout not verified", icon: "TriangleAlert", color: statusWarning },
  { ending: "failed", title: "Merged, rollout failed", icon: "CircleAlert", color: statusDanger },
  // Without a forge.
  { ending: null, title: "The run is finished", icon: "CircleCheck", color: statusSuccess },
])("the summary has the title “$title” and the icon of its tone", async ({ ending, title, icon, color }) => {
  server.send(runSubscription, { run: finished({ ending }) });
  openRunTab();
  const row = (await screen.findByText(title)).parentElement as HTMLElement;
  expect(within(row).getByTestId(`${icon} ${color}`)).toBeTruthy();
});

const directory = "/home/ada/.paseo/worktrees/sign-up";
const leftovers = {
  workspaces: [{ directory, why: "Its uncommitted files could not be committed. error:\n3 problems" }],
  branches: ["leave", "admin"],
};

// They hold work that is nowhere else.
test("names what clearing the child workspaces left, under the run outline", async () => {
  server.send(runSubscription, { run: run(refine) });
  openRunTab();
  await screen.findByRole("group", { name: "Run outline" });
  expect(screen.queryByText("Left by child agents")).toBeNull();
  server.send(runSubscription, { run: { ...run(refine), leftovers } });
  for (const text of ["Left by child agents", "leave", "admin", "sign-up", directory, /could not be committed/]) {
    expect(screen.getByText(text)).toBeTruthy();
  }
});

test("the summary of a finished run names what was left, and the outline doesn't repeat it", async () => {
  server.send(runSubscription, { run: { ...finished({ branch: "newsletter" }), leftovers } });
  openRunTab();
  await screen.findByText("The run is finished");
  const summary = screen.getByText(/Branch:/).textContent;
  expect(summary).toContain("- **Branches not merged into the run's:** `leave`, `admin`\n");
  // One line, or it would end the list.
  expect(summary).toMatch(/\n {2}- `\/home\/ada\/.paseo\/worktrees\/sign-up`: Its uncommitted .* 3 problems$/);
  expect(screen.queryByText("Left by child agents")).toBeNull();
});

// Refine ended in it, so there is no briefing.
test("the summary links the map where there was one", async () => {
  server.send(runSubscription, { run: finished({ map: `${forge}/issues/1`, spec: `${forge}/issues/9` }) });
  openRunTab();
  expect(await screen.findByText(/Map:/)).toBeTruthy();
  expect(screen.queryByText(/Briefing/)).toBeNull();
  expect(links()).toEqual([
    [`${forge}/issues/1`, `${forge}/issues/1`],
    [`${forge}/issues/9`, `${forge}/issues/9`],
  ]);
});

// Before the first answer, nothing claims that there is no run.
test("shows that it is loading, and then how to start a run", async () => {
  openRunTab();
  expect(screen.getByText("Loading file...")).toBeTruthy();
  expect(screen.queryByText("No run here yet")).toBeNull();

  server.send(runSubscription, { run: null });
  expect(screen.getByText("No run here yet")).toBeTruthy();
  expect(screen.getByText(/: \/deliver <work>$/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open the settings" }));
  expect(client.openSettings).toHaveBeenCalledExactlyOnceWith("settings");
});

const outline = () =>
  within(screen.getByRole("group", { name: "Run outline" }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);

const questions = (count: number): AgentView["round"] => ({
  id: "round-1",
  number: 1,
  questions: Array.from({ length: count }, (_, index) => ({
    title: `Question ${index + 1}`,
    body: "Yes or no?",
    recommended: "Yes",
  })),
  answers: Array.from({ length: count }, () => ({ picks: [], text: "" })),
});
const limit = [{ title: "Its last turn failed", detail: "You've hit your limit · resets 3pm", inSettings: false }];

for (const [words, agent] of [
  ["running", {}],
  ["waits for you", { state: "waiting" }],
  ["1 question", { state: "waiting", round: questions(1) }],
  ["5 questions", { state: "waiting", round: questions(5) }],
  ["failed", { state: "failed", failure: limit }],
  ["failed · 2 questions", { state: "failed", failure: limit, round: questions(2) }],
  ["finished", { state: "finished" }],
] satisfies [string, Partial<AgentView>][]) {
  test(`the outline shows a stage as "${words}"`, async () => {
    server.send(runSubscription, { run: run({ ...refine, ...agent }) });
    openRunTab();
    await screen.findByLabelText("Chat of agent-1");
    expect(outline()[0]).toBe(`Refine${words}0123456 · 2026-12-24`);
  });
}

// The chat stays, because a message there brings the agent back.
test("shows the provider's message above the chat of a failed agent, until it goes on", async () => {
  server.send(runSubscription, { run: run({ ...refine, state: "failed", failure: limit }) });
  openRunTab();
  const alert = await screen.findByRole("alert");
  expect(within(alert).getByText("Its last turn failed")).toBeTruthy();
  expect(within(alert).getByText("You've hit your limit · resets 3pm")).toBeTruthy();
  expect(within(alert).queryByRole("button")).toBeNull();
  expect(screen.getByPlaceholderText("Message Refine")).toBeTruthy();

  server.send(runSubscription, { run: run(refine) });
  expect(screen.queryByRole("alert")).toBeNull();
});

test("says why Refine could not be started", async () => {
  const failure = [{ title: "Its start failed", detail: "spawn claude ENOENT", inSettings: false }];
  server.send(runSubscription, { run: run({ ...refine, state: "failed", created: false, failure }) });
  openRunTab();
  expect(await screen.findByText("Refine could not be started")).toBeTruthy();
  expect(screen.getByText("spawn claude ENOENT")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Open the settings" })).toBeNull();
  expect(screen.queryByLabelText("Chat of agent-1")).toBeNull();
});

test("leads to the settings when a stage's row no longer works", async () => {
  const detail = "The Refine row is set to “fable”. Choose another model.";
  const failure = [{ title: "Refine: this model is no longer offered", detail, inSettings: true }];
  server.send(runSubscription, { run: run({ ...refine, state: "failed", created: false, failure }) });
  openRunTab();
  expect(await screen.findByText(detail)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open the settings" }));
  expect(client.openSettings).toHaveBeenCalledExactlyOnceWith("settings");
});

// The handler of the subscription failed, for example.
test("shows that the run could not be loaded, and tries again", async () => {
  openRunTab();
  server.fail(runSubscription, "The disk is full");
  expect(screen.getByText("Could not load the run")).toBeTruthy();
  expect(screen.getByText("The disk is full")).toBeTruthy();

  server.send(runSubscription, { run: run(refine) });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(screen.getByLabelText("Chat of agent-1")).toBeTruthy();
  expect(screen.queryByText("Could not load the run")).toBeNull();
});

test("goes on after a restart of Paseo", async () => {
  server.send(runSubscription, { run: run(refine) });
  openRunTab();
  const chat = await screen.findByLabelText("Chat of agent-1");

  server.stopPlugin();
  expect(screen.getByLabelText("Chat of agent-1")).toBe(chat);
  expect(screen.queryByText("Could not load the run")).toBeNull();

  server.send(runSubscription, { run: run({ ...refine, state: "failed" }) });
  await act(async () => server.reconnect());
  expect(screen.getByLabelText("Refine, failed")).toBeTruthy();
  expect(screen.getByLabelText("Chat of agent-1")).toBe(chat);
});

test("a tab opened while Paseo restarts shows the run afterwards", async () => {
  server.stopPlugin();
  await act(async () => openRunTab());
  expect(screen.queryByText("Could not load the run")).toBeNull();

  server.send(runSubscription, { run: run(refine) });
  await act(async () => server.reconnect());
  expect(screen.getByLabelText("Chat of agent-1")).toBeTruthy();
});
