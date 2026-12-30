import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { type AgentView, type RunView, runSubscription } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { noPaseo, OpenPanel, renderInPaseo } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

const work = "Customers collect points with every order";
const nothing = { questions: 0, answers: 0, references: [] };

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

beforeEach(() => {
  server = new Subscriptions();
});

function tell(agents: AgentView[], more: Partial<RunView> = {}): void {
  const stages: RunView["stages"] = [{ name: "Implement", state: agents.at(-1)!.state, agents }];
  act(() => server.send(runSubscription, { run: { work, stages, summary: null, ...more } }));
}

async function openRunTab(answer = vi.fn(async (): Promise<object> => ({ refused: null }))) {
  const RunTab = loadClientPart(server).panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  await act(async () => renderInPaseo(<OpenPanel Component={RunTab} />, answer, noPaseo, server));
  return answer;
}

const press = (element: HTMLElement) => act(async () => fireEvent.click(element));
const openControls = () => press(screen.getByRole("button", { name: "Run controls" }));
const dialog = (name = "Implement") => within(screen.getByRole("dialog", { name: `Retry ${name}?` }));
const handOver = () => dialog().queryByRole("checkbox", { name: "Hand over my answers" });
const retry = () => press(dialog().getByRole("button", { name: "Retry" }));

async function ask(name = "Implement") {
  await openControls();
  await press(screen.getByRole("menuitem", { name: `Retry ${name}` }));
  return dialog(name);
}

test("asks first, says what is lost, and sends nothing until the human agrees", async () => {
  tell([agent("Implement", "running", { retry: nothing })]);
  const answer = await openRunTab();
  const asked = await ask();
  expect(asked.getByText(/This conversation is not carried over\. Its chat stays, marked “replaced”/)).toBeTruthy();
  // The typed work can't be edited.
  expect(asked.getByText(work)).toBeTruthy();
  expect(asked.queryByRole("textbox")).toBeNull();
  expect(handOver()).toBeNull();
  expect(asked.queryByText(/child agents|questions|stopped/)).toBeNull();

  await press(asked.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(answer).not.toHaveBeenCalled();

  await ask();
  await retry();
  expect(answer).toHaveBeenCalledExactlyOnceWith("run.retry", {
    agentId: "Implement",
    withAnswers: false,
    corrections: [],
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("says what else it brings about", async () => {
  const children = [{ id: "child", name: "Sign up", state: "stopped" as const, depth: 1 }];
  const offered = { ...nothing, questions: 1 };
  tell([agent("Implement", "stopped", { retry: offered, children })], { stopped: { notStopped: [] } });
  await openRunTab();
  const asked = await ask();
  expect(asked.getByText("Its child agents are stopped, and their workspaces are cleared.")).toBeTruthy();
  expect(asked.getByText("Its open questions are closed, with the answers that you have not sent.")).toBeTruthy();
  expect(asked.getByText("This run is stopped. Retry also continues its other agents.")).toBeTruthy();
});

test("hands over the answers unless the human switches that off", async () => {
  tell([agent("Implement", "running", { retry: { questions: 0, answers: 3, references: [] } })]);
  const answer = await openRunTab();
  const asked = await ask();
  expect(asked.getByText("The 3 that you have sent")).toBeTruthy();
  expect(handOver()!.getAttribute("aria-checked")).toBe("true");
  await retry();
  expect(answer).toHaveBeenLastCalledWith("run.retry", expect.objectContaining({ withAnswers: true }));

  await ask();
  await press(handOver()!);
  expect(handOver()!.getAttribute("aria-checked")).toBe("false");
  await retry();
  expect(answer).toHaveBeenLastCalledWith("run.retry", expect.objectContaining({ withAnswers: false }));
});

const references = [
  { id: "spec", label: "Spec", value: "docs/spec.md" },
  { id: "tickets.0", label: "Ticket: Sign up", value: "docs/01.md" },
];

test("shows the references, and says what is wrong with a correction", async () => {
  tell([agent("Implement", "failed", { retry: { questions: 0, answers: 0, references } })]);
  const why = "docs/spce.md does not exist in this worktree.";
  const answer = await openRunTab(vi.fn(async () => ({ refused: why })));
  const asked = await ask();
  const field = (name: string) => asked.getByRole<HTMLInputElement>("textbox", { name });
  expect(["Spec", "Ticket: Sign up"].map((name) => field(name).value)).toEqual(["docs/spec.md", "docs/01.md"]);
  expect(asked.getByText("A correction holds for all later stages too.")).toBeTruthy();

  fireEvent.change(field("Spec"), { target: { value: "docs/spce.md" } });
  await retry();
  expect(answer).toHaveBeenCalledExactlyOnceWith("run.retry", {
    agentId: "Implement",
    withAnswers: false,
    // Only what was changed here: the other one can have been corrected elsewhere since.
    corrections: [{ id: "spec", value: "docs/spce.md" }],
  });
  expect(asked.getByRole("alert").textContent).toBe(why);
  // What was typed stays, to be put right.
  expect(field("Spec").value).toBe("docs/spce.md");
  fireEvent.change(field("Spec"), { target: { value: "docs/spec-2.md" } });
  expect(asked.queryByRole("alert")).toBeNull();
  answer.mockResolvedValueOnce({ refused: null } as never);
  await retry();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a Retry that doesn't reach the server is said, also when its dialog was closed meanwhile", async () => {
  tell([agent("Implement", "running", { retry: nothing })], {
    settable: { stage: "implement", working: [], tickets: [] },
  });
  let fail: (error: Error) => void = () => {};
  const answer = await openRunTab(vi.fn(() => new Promise<object>((_, reject) => (fail = reject))));
  await ask();
  await retry();
  await retry();
  expect(answer).toHaveBeenCalledTimes(1);
  await press(dialog().getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  // Until its call has ended there is no second one, which could then be open beside it.
  await openControls();
  await press(screen.getByRole("menuitem", { name: "Set result by hand" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => fail(new Error("Paseo is not reachable")));
  expect(dialog().getByRole("alert").textContent).toContain("Paseo is not reachable");
});

test("Space opens the dialog from the menu, and switches the answers off", async () => {
  tell([agent("Implement", "running", { retry: { questions: 0, answers: 3, references: [] } })]);
  await openRunTab();
  await openControls();
  const space = (element: HTMLElement) => act(async () => fireEvent.keyDown(element, { key: " " }));
  await space(screen.getByRole("menuitem", { name: "Retry Implement" }));
  await space(handOver()!);
  expect(handOver()!.getAttribute("aria-checked")).toBe("false");
});

test("names each agent that can be replaced, and only those", async () => {
  const [law, wording] = ["What does the law ask?", "What does the mail say?"] as const;
  tell([
    agent("Done", "finished"),
    agent(law, "running", { retry: nothing }),
    agent(wording, "waiting", { retry: nothing }),
  ]);
  const answer = await openRunTab();
  await openControls();
  const items = screen.getAllByRole("menuitem").map(({ textContent }) => textContent);
  expect(items.filter((item) => item?.startsWith("Retry"))).toEqual([`Retry ${law}`, `Retry ${wording}`]);
  await press(screen.getByRole("menuitem", { name: `Retry ${wording}` }));
  await press(dialog(wording).getByRole("button", { name: "Retry" }));
  expect(answer).toHaveBeenCalledExactlyOnceWith("run.retry", expect.objectContaining({ agentId: wording }));
});

// With the same key for both, React leaves the old one in the open menu.
test("two tickets with the same title each keep a control of their own", async () => {
  const twin = (id: string, more?: Partial<AgentView>) => agent("Pick a library", "running", { id, ...more });
  tell([twin("one", { retry: nothing }), twin("two", { retry: nothing })]);
  const answer = await openRunTab();
  await openControls();
  const controls = () => screen.getAllByRole("menuitem", { name: "Retry Pick a library" });
  expect(controls()).toHaveLength(2);

  tell([twin("one", { retry: nothing }), twin("two", { retry: nothing })], { stopped: { notStopped: [] } });
  expect(controls()).toHaveLength(2);
  await press(controls()[1]!);
  await press(dialog("Pick a library").getByRole("button", { name: "Retry" }));
  expect(answer).toHaveBeenCalledExactlyOnceWith("run.retry", expect.objectContaining({ agentId: "two" }));
});
