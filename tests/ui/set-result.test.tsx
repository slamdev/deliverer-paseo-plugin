import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { type AgentView, type RunView, runSubscription, type Settable, type StageView } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { noPaseo, OpenPanel, renderInPaseo, surfaceProps } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

const work = "Guests ask for a table by the window";
const forge = "https://github.com/slamdev/tables/issues";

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

let server: Subscriptions;
let files: string[];
// Why the server could not list them, or `null`.
let failure: string | null;
// What the server says to a result: a reason to refuse it, or `null`.
let refused: string | null;
let answer: ReturnType<typeof vi.fn<(method: string, input: unknown) => Promise<unknown>>>;

beforeEach(() => {
  server = new Subscriptions();
  files = [];
  failure = null;
  refused = null;
  answer = vi.fn(async (method) => (method === "run.uncommitted" ? { files, failure } : { refused }));
});

const running: StageView = { name: "Refine", state: "running", agents: [agent("Refine", "running")] };

const tell = (settable: Settable | undefined, { stages = [running], ...more }: Partial<RunView> = {}) =>
  act(() =>
    server.send(runSubscription, { run: { work, stages, summary: null, ...(settable && { settable }), ...more } }),
  );

async function openRunTab(props: Partial<PluginWorkspacePanelProps> = {}) {
  const RunTab = loadClientPart(server).panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  await act(async () => renderInPaseo(<OpenPanel Component={RunTab} {...props} />, answer, noPaseo, server));
}

const press = (element: HTMLElement) => act(async () => fireEvent.click(element));
const form = () => within(screen.getByRole("dialog"));
const type = (field: string, text: string) =>
  fireEvent.change(form().getByRole("textbox", { name: field }), { target: { value: text } });
const send = () => press(form().getByRole("button", { name: "Set result" }));
const canSend = () => form().getByRole("button", { name: "Set result" }).getAttribute("aria-disabled") !== "true";
const sent = () => answer.mock.calls.filter(([method]) => method === "run.set").map(([, input]) => input);
const notes = () =>
  form()
    .queryAllByRole("note")
    .map(({ textContent }) => textContent);

async function openForm(settable: Settable, more?: Partial<RunView>) {
  tell(settable, more);
  await openRunTab();
  await press(screen.getByRole("button", { name: "Run controls" }));
  await press(screen.getByRole("menuitem", { name: "Set result by hand" }));
}

// Refine can also have a map.
const chooseBriefing = () => press(form().getByRole("radio", { name: "Briefing" }));

const only = (stage: Settable["stage"], working: string[] = []): Settable => ({ stage, working, tickets: [] });

test("the form takes the result of the stage, and sending it is the confirmation", async () => {
  await openForm(only("refine"));
  expect(screen.getByRole("dialog", { name: "Set the result of Refine" })).toBeTruthy();
  expect(canSend()).toBe(false);
  await chooseBriefing();
  expect(canSend()).toBe(false);
  type("Briefing", `${forge}/1`);
  await send();
  expect(sent()).toEqual([{ workspaceId: "workspace-1", stage: "refine", field: "briefing", value: `${forge}/1` }]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test.each<[Settable["stage"], string[]]>([
  ["refine", ["Map", "Briefing"]],
  ["implement", ["PR", "Branch, without a forge"]],
  ["settle", ["PR", "Branch, without a forge"]],
  ["review", ["PR", "Branch, without a forge"]],
  ["pr", ["PR", "Branch, without a forge"]],
])("the form for %s asks which of two results it is", async (stage, choices) => {
  await openForm(only(stage));
  expect(form().queryByRole("textbox")).toBeNull();
  expect(
    form()
      .getAllByRole("radio")
      .map((radio) => radio.getAttribute("aria-label")),
  ).toEqual(choices);
  const [first = "", second = ""] = choices;
  await press(form().getByRole("radio", { name: first }));
  type(first, "one");
  await press(form().getByRole("radio", { name: second }));
  // Each keeps what was typed for it.
  expect(form().getByRole<HTMLInputElement>("textbox", { name: second }).value).toBe("");
  await press(form().getByRole("radio", { name: first }));
  expect(form().getByRole<HTMLInputElement>("textbox", { name: first }).value).toBe("one");
});

const GOES_ON = "The run goes on with this as if the stage's agent had reported it.";
const ENDS = "The run ends with this, as if the stage's agent had reported it.";

test.each<[Settable["stage"], string, string]>([
  ["settle", "Branch, without a forge", GOES_ON],
  ["pr", "PR", GOES_ON],
  ["pr", "Branch, without a forge", ENDS],
  ["merge", "Merged", GOES_ON],
  ["merge", "PR closed", ENDS],
  ["rollout", "Shipped", ENDS],
  ["rollout", "Merged, rollout not verified", ENDS],
  ["rollout", "Merged, rollout failed", ENDS],
])("the form for %s with %s says whether the run ends", async (stage, choice, sentence) => {
  await openForm(only(stage));
  expect(form().getByText(stage === "rollout" ? ENDS : GOES_ON)).toBeTruthy();
  await press(form().getByRole("radio", { name: choice }));
  expect(form().getByText(sentence)).toBeTruthy();
});

test.each<[Settable["stage"], string, string[], string]>([
  ["merge", "Merge", ["Merged", "PR closed"], "merged"],
  ["rollout", "Rollout", ["Shipped", "Merged, rollout not verified", "Merged, rollout failed"], "shipped"],
])("the form for %s asks which of its results it is, and nothing is typed", async (stage, name, choices, field) => {
  await openForm(only(stage, [name]));
  const results = form().getAllByRole("radio");
  expect(results.map((radio) => radio.getAttribute("aria-label"))).toEqual(choices);
  expect(notes()).toEqual([`${STOPS}${name}`]);
  expect(canSend()).toBe(false);
  await press(form().getByRole("radio", { name: choices[0] }));
  expect(form().queryByRole("textbox")).toBeNull();
  await send();
  expect(sent()).toEqual([{ workspaceId: "workspace-1", stage, field, value: "" }]);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the form for Trim takes a spec and nothing else", async () => {
  await openForm(only("trim"));
  expect(form().queryByRole("radio")).toBeNull();
  expect(form().getAllByRole("textbox")).toHaveLength(1);
  type("Spec", `${forge}/2`);
  await send();
  expect(sent()).toMatchObject([{ stage: "trim", field: "spec", value: `${forge}/2` }]);
});

test("tickets are typed one per line", async () => {
  await openForm(only("tickets"));
  const lines = `${forge}/3 The form\n${forge}/4 The mail`;
  type("Tickets", lines);
  await send();
  expect(sent()).toMatchObject([{ stage: "tickets", field: "tickets", value: lines }]);
});

const onMap: Settable = {
  stage: "workTheMap",
  working: ["Which tables have a window", "Explore", "How far ahead"],
  tickets: [
    {
      reference: `${forge}/2`,
      title: "Which tables have a window",
      working: ["Which tables have a window", "Explore"],
    },
    { reference: `${forge}/3`, title: "How far ahead", working: ["How far ahead"] },
    { reference: `${forge}/4`, title: "What a guest sees", working: [] },
  ],
};

const STOPS = "These agents still work on it. They are stopped, and their open questions close.";

test("on the map, one ticket is closed, and only its agents are named", async () => {
  await openForm(onMap);
  // Whom it stops depends on the choice.
  expect(notes()).toEqual([]);
  const inTracker = "Close it in the tracker as well. Otherwise the next agent finds it open, and it starts again.";
  expect(form().queryByText(inTracker)).toBeNull();
  await press(form().getByRole("radio", { name: "One ticket is closed" }));
  expect(canSend()).toBe(false);
  expect(notes()).toEqual([]);
  expect(form().getByText(inTracker)).toBeTruthy();
  await press(form().getByRole("radio", { name: "Which tables have a window" }));
  expect(notes()).toEqual([`${STOPS}Which tables have a windowExplore`]);
  await press(form().getByRole("radio", { name: "What a guest sees" }));
  expect(notes()).toEqual([]);
  await send();
  expect(sent()).toMatchObject([{ stage: "workTheMap", field: "ticket", value: `${forge}/4` }]);
});

test("on the map, all of it can be complete, and all its agents are named", async () => {
  await openForm(onMap);
  await press(form().getByRole("radio", { name: "The whole map is complete" }));
  expect(notes()).toEqual([`${STOPS}${onMap.working.join("")}`]);
  await send();
  expect(sent()).toMatchObject([{ field: "complete", value: "" }]);
});

test("a map without open tickets can only be complete, and the form says so", async () => {
  await openForm(only("workTheMap", ["Map agent"]));
  expect(form().queryByRole("radio")).toBeNull();
  expect(form().getByText("The whole map is complete")).toBeTruthy();
  expect(canSend()).toBe(true);
});

// The server refuses a ticket that is closed already. The whole map would be accepted.
test("a chosen ticket stays chosen when it was the last one and is closed meanwhile", async () => {
  await openForm({ ...onMap, tickets: onMap.tickets.slice(0, 1) });
  await press(form().getByRole("radio", { name: "One ticket is closed" }));
  await press(form().getByRole("radio", { name: "Which tables have a window" }));
  tell(only("workTheMap", ["Map agent"]));
  refused = "This ticket is not open any more. Nothing was set.";
  await send();
  expect(sent()).toMatchObject([{ field: "ticket", value: `${forge}/2` }]);
  expect(form().getByRole("alert").textContent).toBe(refused);

  refused = null;
  await press(form().getByRole("radio", { name: "The whole map is complete" }));
  await send();
  expect(sent().at(-1)).toMatchObject({ field: "complete" });
});

test("the form names who is stopped and what is not committed, and says that a stopped run goes on", async () => {
  files = ["docs/briefing.md", "notes.txt"];
  await openForm(only("refine", ["Refine", "Explore"]), { stopped: { notStopped: [] } });
  await form().findByText("notes.txt");
  expect(notes()).toEqual([
    `${STOPS}RefineExplore`,
    "This run is stopped. It goes on with this, and so do all its other agents.",
    "These files are not committed. They stay as they are.docs/briefing.mdnotes.txt",
  ]);
  await chooseBriefing();
  type("Briefing", "docs/briefing.md");
  expect(canSend()).toBe(true);
});

test("the form says when it can't tell which files are not committed, and still takes the result", async () => {
  answer.mockImplementation(async (method) => {
    if (method === "run.uncommitted") throw new Error("Paseo is not reachable");
    return { refused };
  });
  await openForm(only("refine"));
  await form().findByText("Paseo is not reachable");
  expect(notes()).toEqual(["It could not be checked which files are not committed.Paseo is not reachable"]);
  await chooseBriefing();
  type("Briefing", "docs/briefing.md");
  await send();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the form says why Git could not list the files that are not committed", async () => {
  failure = "fatal: .git/index: index file smaller than expected";
  await openForm(only("refine"));
  await form().findByText(failure);
  expect(notes()).toEqual([`It could not be checked which files are not committed.${failure}`]);
});

test("a refused result stays in the form with the reason, and can be put right", async () => {
  refused = "docs/brief.md does not exist in this worktree.";
  await openForm(only("spec"));
  type("Spec", "docs/brief.md");
  await send();
  expect(form().getByRole("alert").textContent).toBe(refused);
  refused = null;
  type("Spec", "docs/spec.md");
  expect(form().queryByRole("alert")).toBeNull();
  await send();
  expect(sent()).toHaveLength(2);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a result that doesn't reach the server comes back, also when the form was closed meanwhile", async () => {
  const retry = { questions: 0, answers: 0, references: [] };
  await openForm(only("spec"), {
    stages: [{ name: "Spec", state: "running", agents: [agent("Spec", "running", { retry })] }],
  });
  type("Spec", "docs/spec.md");
  let fail = (_error: Error) => {};
  answer.mockImplementation(() => new Promise((_resolve, reject) => (fail = reject)));
  await send();
  expect(canSend()).toBe(false);
  await press(form().getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  // Until its call has ended there is no second dialog, which could then be open beside it.
  await press(screen.getByRole("button", { name: "Run controls" }));
  await press(screen.getByRole("menuitem", { name: "Retry Spec" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => fail(new Error("Paseo is not reachable")));
  expect(form().getByRole<HTMLInputElement>("textbox", { name: "Spec" }).value).toBe("docs/spec.md");
  expect(form().getByRole("alert").textContent).toContain("Paseo is not reachable");
  expect(canSend()).toBe(true);
});

// The server refuses a result for a stage that is over.
test("the form stays with its stage when the run moves on", async () => {
  await openForm(only("refine", ["Refine"]));
  await chooseBriefing();
  type("Briefing", "docs/briefing.md");
  tell(only("spec", ["Spec"]));
  expect(screen.getByRole("dialog", { name: "Set the result of Refine" })).toBeTruthy();
  expect(notes()).toEqual([]);
  await send();
  expect(sent()).toMatchObject([{ stage: "refine" }]);
});

test("nothing to set, no control", async () => {
  tell(undefined);
  await openRunTab();
  await press(screen.getByRole("button", { name: "Run controls" }));
  expect(screen.queryByRole("menuitem", { name: "Set result by hand" })).toBeNull();
});

test("on a phone, the form opens from the outline", async () => {
  tell(only("refine"));
  await openRunTab({ layout: { ...surfaceProps.layout, compact: true } });
  await press(screen.getByRole("button", { name: "Back to the run" }));
  await press(screen.getByRole("button", { name: "Run controls" }));
  await press(screen.getByRole("menuitem", { name: "Set result by hand" }));
  await chooseBriefing();
  expect(form().getByRole("textbox", { name: "Briefing" })).toBeTruthy();
});

const lines = () =>
  within(screen.getByRole("group", { name: "Run outline" }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);

test("a stage and a ticket that were set by hand are marked, also one that never had an agent", async () => {
  const [window, ahead, guest] = onMap.tickets.map(({ title }) => title) as [string, string, string];
  tell(only("workTheMap"), {
    stages: [
      {
        name: "Refine",
        state: "finished",
        setByHand: true,
        agents: [agent("Refine", "finished", { setByHand: true })],
      },
      {
        name: "Work the map",
        state: "running",
        agents: [
          agent(window, "running", { ticketType: "research" }),
          agent(ahead, "finished", { ticketType: "grilling", setByHand: true }),
          agent(guest, "finished", { ticketType: "prototype", setByHand: true, created: false }),
        ],
      },
    ],
  });
  await openRunTab();
  expect(lines()).toEqual([
    "Refineset by hand0123456 · 2026-12-24",
    "Work the maprunning0123456 · 2026-12-24",
    `${window}research · running`,
    `${ahead}grilling · set by hand`,
    `${guest}prototype · set by hand`,
  ]);
  await press(screen.getByRole("button", { name: `${guest}, prototype · set by hand` }));
  expect(screen.getByText(`${guest} was set by hand`)).toBeTruthy();
  expect(screen.queryByLabelText(/^Chat of /)).toBeNull();
});
