import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test } from "vitest";
import type { RoundView } from "../../shared/questions";
import { type AgentView, runSubscription, type StageView } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { noPaseo, OpenPanel, renderInPaseo } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

const work = "Customers collect points with every order";

const agent = (name: string, state: AgentView["state"], more: Partial<AgentView> = {}): AgentView => ({
  id: name,
  name,
  state,
  failure: [],
  startedWith: work,
  skills: triedSkills,
  created: true,
  round: null,
  sentRounds: [],
  children: [],
  ...more,
});

const round = (count: number): RoundView => ({
  id: `round of ${count}`,
  number: 1,
  questions: Array.from({ length: count }, (_, index) => ({ title: `Q${index}`, body: "?", recommended: "Yes" })),
  answers: Array.from({ length: count }, () => ({ picks: [], text: "" })),
});

// A stage with one agent, which has its name.
const stage = (name: StageView["name"], state: AgentView["state"], more?: Partial<AgentView>): StageView => ({
  name,
  state,
  agents: [agent(name, state, more)],
});

const later = (name: StageView["name"]): StageView => ({ name, state: "not started", agents: [] });

let server: Subscriptions;

beforeEach(() => {
  server = new Subscriptions();
});

const tell = (...stages: StageView[]) => server.send(runSubscription, { run: { work, stages, summary: null } });

async function openRunTab(props: Partial<PluginWorkspacePanelProps> & { kept?: { state?: unknown } } = {}) {
  const RunTab = loadClientPart(server).panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  const answer = () => Promise.reject(new Error("The tab makes no calls"));
  await act(async () => renderInPaseo(<OpenPanel Component={RunTab} {...props} />, answer, noPaseo, server));
}

const shownChat = () => screen.queryByLabelText(/^Chat of /)?.getAttribute("aria-label");
const outline = () => within(screen.getByRole("group", { name: "Run outline" }));
const press = (button: HTMLElement) => fireEvent.click(button);
const pressLine = (name: string) => press(outline().getByRole("button", { name: new RegExp(`^${name},`) }));
const strip = () => within(screen.getByRole("list", { name: "Elsewhere in this run" }));
const stripLines = () =>
  screen.queryByRole("list", { name: "Elsewhere in this run" })
    ? strip()
        .getAllByRole("listitem")
        .map(({ textContent }) => textContent)
    : [];

// The human reads why something was decided while the run goes on.
test("stays on an earlier stage when the run moves on, until the human goes back", async () => {
  tell(stage("Refine", "finished"), stage("Spec", "running"), later("Tickets"));
  await openRunTab();
  expect(shownChat()).toBe("Chat of Spec");
  expect(stripLines()).toEqual([]);

  pressLine("Refine");
  expect(shownChat()).toBe("Chat of Refine");
  expect(stripLines()).toEqual(["Spec: runningOpen"]);

  tell(stage("Refine", "finished"), stage("Spec", "finished"), stage("Tickets", "waiting", { round: round(2) }));
  expect(shownChat()).toBe("Chat of Refine");
  expect(stripLines()).toEqual(["Tickets: 2 questionsOpen"]);

  press(strip().getByRole("button", { name: "Open Tickets" }));
  expect(shownChat()).toBe("Chat of Tickets");
  expect(stripLines()).toEqual([]);
});

const map = (state: StageView["state"], ...agents: AgentView[]): StageView => ({ name: "Work the map", state, agents });
const [provider, worth, page] = ["What the provider allows", "What a point is worth", "How the page looks"] as const;

const lines = () =>
  outline()
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);

// A stage with one agent is that agent, so the two share a line.
test("lists the agents of a stage under it only when there are several", async () => {
  const older = { ...triedSkills, commit: "f".repeat(40) };
  tell(
    stage("Refine", "finished"),
    map("waiting", agent(provider, "running", { skills: older }), agent(worth, "waiting", { round: round(2) })),
    later("Spec"),
  );
  await openRunTab();
  expect(lines()).toEqual([
    "Refinefinished0123456 · 2026-12-24",
    // It names both skills, because an update came between its agents.
    "Work the map2 questionsfffffff · 2026-12-24, 0123456 · 2026-12-24",
    `${provider}running`,
    `${worth}2 questions`,
    "Specnot started",
  ]);
  const buttons = outline().getAllByRole("button");
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
    "Refine, finished",
    `${provider}, running`,
    `${worth}, 2 questions`,
  ]);
  expect(outline().getByRole("button", { current: true })).toBe(buttons[2]);
});

// The cap on parallel conversations holds them back, or a ticket agent that has failed.
test("lists the tickets that wait to start after the ticket agents, also after a single one", async () => {
  const waitingTickets = [
    { reference: "issues/04.md", title: page, type: "prototype" as const },
    { reference: "issues/02.md", title: worth, type: "grilling" as const },
  ];
  const one = map("running", agent(provider, "running", { ticketType: "research" }));
  tell({ ...one, waitingTickets });
  await openRunTab();
  expect(lines()).toEqual([
    "Work the maprunning0123456 · 2026-12-24",
    `${provider}research · running`,
    `${page}prototype · waits to start`,
    `${worth}grilling · waits to start`,
  ]);
  // There is no chat to open yet.
  expect(outline().getAllByRole("button")).toHaveLength(1);
  expect(shownChat()).toBe(`Chat of ${provider}`);

  tell({ ...one, waitingTickets: [] });
  expect(lines()).toEqual(["Work the maprunning0123456 · 2026-12-24"]);
});

test("shows the first of several agents that needs the human", async () => {
  tell(map("failed", agent(provider, "running"), agent(worth, "failed"), agent(page, "waiting")));
  await openRunTab();
  expect(shownChat()).toBe(`Chat of ${worth}`);
  expect(screen.getByLabelText("Full message box").getAttribute("placeholder")).toBe(`Message ${worth}`);
});

test("shows an agent that still works when none of several needs the human", async () => {
  tell(map("running", agent(provider, "finished"), agent(worth, "running"), agent(page, "running")));
  await openRunTab();
  expect(shownChat()).toBe(`Chat of ${worth}`);
});

// An agent earlier in the list must not take the chat away from under the human's answer.
test("stays with an agent while it needs the human, and then shows the next one that does", async () => {
  tell(map("waiting", agent(provider, "running"), agent(worth, "waiting"), agent(page, "running")));
  await openRunTab();
  tell(map("waiting", agent(provider, "waiting"), agent(worth, "waiting"), agent(page, "running")));
  expect(shownChat()).toBe(`Chat of ${worth}`);
  expect(stripLines()).toEqual([`${provider}: waits for youOpen`]);

  tell(map("waiting", agent(provider, "waiting"), agent(worth, "running"), agent(page, "running")));
  expect(shownChat()).toBe(`Chat of ${provider}`);
  expect(stripLines()).toEqual([]);

  tell(map("running", agent(provider, "finished"), agent(worth, "running"), agent(page, "running")));
  expect(shownChat()).toBe(`Chat of ${provider}`);
});

test("stays with the agent that the human opened, and names the others that need them", async () => {
  tell(map("waiting", agent(provider, "running"), agent(worth, "waiting", { round: round(1) }), agent(page, "failed")));
  await openRunTab();
  pressLine(provider);
  expect(shownChat()).toBe(`Chat of ${provider}`);
  expect(stripLines()).toEqual([`${worth}: 1 questionOpen`, `${page}: failedOpen`]);

  press(strip().getByRole("button", { name: `Open ${page}` }));
  expect(shownChat()).toBe(`Chat of ${page}`);
  expect(stripLines()).toEqual([`${worth}: 1 questionOpen`]);
});

// The stage's button leads to the first one, so only the second has a line of its own.
test("names on an earlier stage the active one and every other agent that needs the human", async () => {
  const asks = agent(worth, "waiting", { round: round(1) });
  tell(stage("Refine", "finished"), map("waiting", agent(provider, "running"), asks, agent(page, "waiting")));
  await openRunTab();
  pressLine("Refine");
  expect(stripLines()).toEqual(["Work the map: 1 questionOpen", `${page}: waits for youOpen`]);

  press(strip().getByRole("button", { name: "Open Work the map" }));
  expect(shownChat()).toBe(`Chat of ${worth}`);
});

// The human changed an answer there, which opened a decision. Its stage stays finished.
test("names an agent of an earlier stage that asks again, wherever the human is", async () => {
  const asksAgain = stage("Refine", "finished", { round: round(1) });
  tell(asksAgain, stage("Spec", "finished"), stage("Tickets", "running"));
  await openRunTab();
  expect(shownChat()).toBe("Chat of Tickets");
  expect(stripLines()).toEqual(["Refine: finished · 1 questionOpen"]);

  pressLine("Spec");
  expect(stripLines()).toEqual(["Tickets: runningOpen", "Refine: finished · 1 questionOpen"]);

  press(strip().getByRole("button", { name: "Open Refine" }));
  expect(shownChat()).toBe("Chat of Refine");
  expect(stripLines()).toEqual(["Tickets: runningOpen"]);
});

test("names a ticket agent that asks again after it has finished its ticket", async () => {
  tell(map("running", agent(provider, "running"), agent(worth, "finished", { round: round(2) })));
  await openRunTab();
  expect(shownChat()).toBe(`Chat of ${provider}`);
  expect(stripLines()).toEqual([`${worth}: finished · 2 questionsOpen`]);
});

// Only an earlier stage holds the tab: the human who opened one of several agents was following the run.
test("moves on with the run from an agent that was opened in the active stage", async () => {
  tell(map("running", agent(provider, "running"), agent(worth, "running")), later("Spec"));
  await openRunTab();
  pressLine(worth);
  tell(map("finished", agent(provider, "finished"), agent(worth, "finished")), stage("Spec", "running"));
  expect(shownChat()).toBe("Chat of Spec");
});

const children: AgentView["children"] = [
  { id: "Sign up", name: "Sign up", state: "running", depth: 1 },
  { id: "Explore", name: "Explore", state: "finished", depth: 2 },
  { id: "Leave", name: "Leave", state: "failed", depth: 1 },
];

// The stage is what its own agent is: a child agent's failure is for the agent that started it.
test("lists the child agents under the agent that they belong to", async () => {
  tell(stage("Implement", "running", { children }));
  await openRunTab();
  const childLines = ["Sign uprunning", "Explorefinished", "Leavefailed"];
  expect(lines().slice(1)).toEqual(childLines);
  expect(lines()[0]).toMatch(/^Implementrunning/);
  expect(stripLines()).toEqual([]);

  tell(map("running", agent(provider, "running", { children }), agent(worth, "running")));
  expect(lines().slice(1)).toEqual([`${provider}running`, ...childLines, `${worth}running`]);
});

test("opens a child agent's chat, and keeps it until the run moves on", async () => {
  tell(stage("Implement", "running", { children }), later("PR"));
  await openRunTab();
  pressLine("Explore");
  expect(shownChat()).toBe("Chat of Explore");
  expect(screen.getByLabelText("Reduced message box").getAttribute("placeholder")).toBe("Message Explore");
  expect(outline().getByRole("button", { current: true }).textContent).toBe("Explorefinished");

  // Its stage agent has questions meanwhile.
  tell(stage("Implement", "waiting", { children, round: round(1) }), later("PR"));
  expect(shownChat()).toBe("Chat of Explore");
  expect(stripLines()).toEqual(["Implement: 1 questionOpen"]);
  press(strip().getByRole("button", { name: "Open Implement" }));
  expect(shownChat()).toBe("Chat of Implement");

  pressLine("Leave");
  tell(stage("Implement", "finished", { children }), stage("PR", "running"));
  expect(shownChat()).toBe("Chat of PR");
});

// Its permission prompt is in its own chat, while the tab shows the stage agent's.
test("names a child agent that waits for the human, and leads to it", async () => {
  const asks = children.map((child) => (child.id === "Explore" ? { ...child, state: "waiting" as const } : child));
  tell(stage("Tickets", "finished"), stage("Implement", "waiting", { children: asks }));
  await openRunTab();
  expect(shownChat()).toBe("Chat of Implement");
  expect(stripLines()).toEqual(["Explore: waits for youOpen"]);
  press(strip().getByRole("button", { name: "Open Explore" }));
  expect(shownChat()).toBe("Chat of Explore");
  // Implement waits for the same prompt.
  expect(stripLines()).toEqual([]);

  pressLine("Tickets");
  expect(stripLines()).toEqual(["Implement: waits for youOpen", "Explore: waits for youOpen"]);
});

const replaced = (id: string, more: Partial<AgentView> = {}) =>
  agent("Implement", "stopped", { id, replaced: true, ...more });

// The human can still write to it, and a notification says so.
test("names an agent of an earlier stage that needs a permission, and a child agent of one", async () => {
  const children = [{ id: "child", name: "Explore", state: "waiting" as const, depth: 1 }];
  tell(stage("Refine", "finished", { needsPermission: true }), stage("Spec", "running", { children }));
  tell(
    stage("Refine", "finished", { needsPermission: true }),
    stage("Spec", "finished", { children }),
    stage("Trim", "running"),
  );
  await openRunTab();
  expect(shownChat()).toBe("Chat of Trim");
  expect(stripLines()).toEqual(["Refine: finished · needs a permissionOpen", "Explore: waits for youOpen"]);
  expect(lines()[0]).toBe("Refinefinished · needs a permission0123456 · 2026-12-24");
  press(strip().getByRole("button", { name: "Open Refine" }));
  expect(shownChat()).toBe("Chat of Refine");
});

test("on a phone, names a child agent at a usage limit, and no other that failed", async () => {
  const child = (name: string, more = {}) => ({ id: name, name, state: "failed" as const, depth: 1, ...more });
  tell(
    stage("Implement", "running", { children: [child("Sign up", { atUsageLimit: true }), child("Explore")] }),
    later("Settle"),
  );
  await openRunTab({ layout: { compact: true, platform: "web" } });
  expect(stripLines()).toEqual(["Sign up: at a usage limitOpen"]);
});

test("lists a replaced agent under its stage, which stays one line with the fresh one", async () => {
  const old = replaced("Old", { children: children.slice(0, 1) });
  tell({ name: "Implement", state: "running", agents: [old, agent("Implement", "running")] });
  await openRunTab();
  expect(lines()).toEqual(["Implementrunning0123456 · 2026-12-24", "Implementreplaced", "Sign uprunning"]);
  expect(shownChat()).toBe("Chat of Implement");

  press(outline().getByRole("button", { name: "Implement, replaced" }));
  expect(shownChat()).toBe("Chat of Old");
  // It still answers the human, and the run goes on elsewhere.
  expect(screen.getByLabelText("Full message box").getAttribute("placeholder")).toBe("Message Implement");
  expect(stripLines()).toEqual(["Implement: runningOpen"]);
  tell({ name: "Implement", state: "running", agents: [{ ...old, state: "running" }, agent("Implement", "running")] });
  expect(shownChat()).toBe("Chat of Old");
  expect(lines()[1]).toBe("Implementreplaced · running");
  press(strip().getByRole("button", { name: "Open Implement" }));
  expect(shownChat()).toBe("Chat of Implement");
});

test("moves on from an agent that was opened once a fresh one takes its place", async () => {
  const before = agent("Implement", "failed", { id: "Old" });
  tell({ name: "Implement", state: "failed", agents: [before] }, later("PR"));
  await openRunTab();
  pressLine("Implement");
  expect(shownChat()).toBe("Chat of Old");
  tell({ name: "Implement", state: "running", agents: [replaced("Old"), agent("Implement", "running")] }, later("PR"));
  expect(shownChat()).toBe("Chat of Implement");
  expect(stripLines()).toEqual([]);
});

const phone = { layout: { compact: true, platform: "ios" as const } };
const outlineIsShown = () => screen.queryByRole("group", { name: "Run outline" }) !== null;
const backToRun = () => press(screen.getByRole("button", { name: "Back to the run" }));

test("a phone opens on the chat, and the outline takes turns with it", async () => {
  tell(stage("Refine", "finished"), stage("Spec", "waiting"), later("Tickets"));
  await openRunTab(phone);
  expect(shownChat()).toBe("Chat of Spec");
  expect(outlineIsShown()).toBe(false);

  backToRun();
  expect(outlineIsShown()).toBe(true);
  expect(shownChat()).toBeUndefined();

  pressLine("Refine");
  expect(outlineIsShown()).toBe(false);
  expect(shownChat()).toBe("Chat of Refine");
  press(strip().getByRole("button", { name: "Open Spec" }));
  expect(shownChat()).toBe("Chat of Spec");
});

test("a phone opens on the outline when the active stage has several agents", async () => {
  tell(stage("Refine", "finished"), map("waiting", agent(provider, "running"), agent(worth, "waiting")));
  await openRunTab(phone);
  expect(outlineIsShown()).toBe(true);
  expect(shownChat()).toBeUndefined();

  pressLine(worth);
  expect(shownChat()).toBe(`Chat of ${worth}`);
  // The outline is out of sight, and a ticket's title doesn't say which stage it belongs to.
  expect(screen.getByText(worth)).toBeTruthy();
  expect(screen.getByText("Work the map · waits for you")).toBeTruthy();
});

test("a phone opens on the chat of a fresh agent, and says that another one was replaced", async () => {
  tell({ name: "Implement", state: "running", agents: [replaced("Old"), agent("Implement", "running")] });
  await openRunTab(phone);
  expect(shownChat()).toBe("Chat of Implement");
  backToRun();
  press(outline().getByRole("button", { name: "Implement, replaced" }));
  expect(shownChat()).toBe("Chat of Old");
  expect(screen.getByText("replaced")).toBeTruthy();
});

test("a phone names the stage of the child agent that it shows", async () => {
  tell(stage("Implement", "running", { children }));
  await openRunTab(phone);
  backToRun();
  pressLine("Explore");
  expect(shownChat()).toBe("Chat of Explore");
  expect(screen.getByText("Implement · finished")).toBeTruthy();
});

// A phone closes the app in the background, and Paseo closes a tab that is out of sight.
test("a tab that opens again shows the chat that the human had opened", async () => {
  const kept = {};
  tell(stage("Refine", "finished"), map("waiting", agent(provider, "running"), agent(worth, "waiting")));
  await openRunTab({ ...phone, kept });
  pressLine("Refine");
  cleanup();

  await openRunTab({ ...phone, kept });
  expect(shownChat()).toBe("Chat of Refine");
  expect(stripLines()).toEqual(["Work the map: waits for youOpen"]);
});
