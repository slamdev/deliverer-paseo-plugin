import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { type AgentView, type RunView, runSubscription } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { toast } from "./paseo-ui";
import { noPaseo, OpenPanel, renderInPaseo, surfaceProps } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

const work = "Customers collect points with every order";

let server: Subscriptions;

beforeEach(() => {
  server = new Subscriptions();
  vi.clearAllMocks();
});

function tell(state: AgentView["state"], more: Partial<RunView> = {}, children: AgentView["children"] = []): void {
  const refine: AgentView = {
    id: "agent-1",
    name: "Refine",
    state,
    failure: [],
    startedWith: work,
    skills: triedSkills,
    created: true,
    round: null,
    sentRounds: [],
    children,
  };
  const stages: RunView["stages"] = [{ name: "Refine", state, agents: [refine] }];
  act(() => server.send(runSubscription, { run: { work, stages, summary: null, ...more } }));
}

const phone = { compact: true, platform: "web" as const };

async function openRunTab(props: Partial<PluginWorkspacePanelProps> = {}, answer = vi.fn(async () => ({}))) {
  const RunTab = loadClientPart(server).panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  await act(async () => renderInPaseo(<OpenPanel Component={RunTab} {...props} />, answer, noPaseo, server));
  return answer;
}

const controls = () => screen.queryByRole("button", { name: "Run controls" });
const strip = () => within(screen.getByRole("status"));
const press = (element: HTMLElement) => act(async () => fireEvent.click(element));

test.each(["running", "waiting", "failed"] as const)(
  "a run that is %s can be stopped with two presses",
  async (state) => {
    tell(state);
    const answer = await openRunTab();
    expect(screen.queryByRole("menuitem")).toBeNull();
    await press(controls()!);
    await press(screen.getByRole("menuitem", { name: "Stop run" }));
    expect(answer).toHaveBeenCalledExactlyOnceWith("run.stop", { workspaceId: "workspace-1" });
    expect(screen.queryByRole("menuitem")).toBeNull();
  },
);

test("a stop that the server doesn't take is said, and can be tried again", async () => {
  tell("running");
  await openRunTab(
    {},
    vi.fn(() => Promise.reject(new Error("Paseo is not reachable"))),
  );
  await press(controls()!);
  await press(screen.getByRole("menuitem", { name: "Stop run" }));
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Paseo is not reachable"));
  expect(controls()).toBeTruthy();
});

test("a stopped run says so above the chat, where the human can write, and offers no second stop", async () => {
  tell("running");
  await openRunTab();
  expect(screen.queryByRole("status")).toBeNull();
  tell("stopped", { stopped: { notStopped: [] } });
  expect(strip().getByText("This run is stopped. Its agents still answer what you write.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Refine, stopped" })).toBeTruthy();
  expect(screen.getByPlaceholderText("Message Refine")).toBeTruthy();
  await press(controls()!);
  expect(screen.queryByRole("menuitem", { name: "Stop run" })).toBeNull();
});

const canContinue: [AgentView["state"], Partial<RunView>][] = [
  ["stopped", { stopped: { notStopped: [] } }],
  ["failed", {}],
  // The server part says this of a child agent.
  ["running", { childAtUsageLimit: true }],
];

test.each(canContinue)(
  "a run that is %s can be continued from its controls, and nothing is asked first",
  async (state, more) => {
    tell(state, more);
    const answer = await openRunTab();
    await press(controls()!);
    await press(screen.getByRole("menuitem", { name: "Continue" }));
    expect(answer).toHaveBeenCalledExactlyOnceWith("run.continue", { workspaceId: "workspace-1" });
  },
);

test.each(["running", "waiting"] as const)("a run that is %s has nothing to continue", async (state) => {
  tell(state);
  await openRunTab();
  await press(controls()!);
  expect(screen.queryByRole("menuitem", { name: "Continue" })).toBeNull();
});

test("a child agent that failed for another reason than a usage limit offers no Continue", async () => {
  tell("running", {}, [{ id: "agent-2", name: "Explore", state: "failed", depth: 1 }]);
  await openRunTab();
  expect(screen.getByRole("button", { name: "Explore, failed" })).toBeTruthy();
  await press(controls()!);
  expect(screen.getByRole("menuitem", { name: "Stop run" })).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: "Continue" })).toBeNull();
});

test.each(["wide", "phone"])("one press above a stopped agent's chat continues the run (%s)", async (view) => {
  tell("stopped", { stopped: { notStopped: [] } });
  let done = () => {};
  const layout = { ...surfaceProps.layout, ...(view === "phone" && phone) };
  const answer = await openRunTab(
    { layout },
    vi.fn(() => new Promise<object>((resolve) => (done = () => resolve({ refused: null })))),
  );
  await press(strip().getByRole("button", { name: "Continue" }));
  // The server waits for an agent that is still being stopped.
  await press(strip().getByRole("button", { name: "Continue" }));
  expect(answer).toHaveBeenCalledExactlyOnceWith("run.continue", { workspaceId: "workspace-1" });
  await act(async () => done());
  tell("running");
  expect(screen.queryByRole("status")).toBeNull();
});

test.each(["the controls", "the strip above the chat"])("a refused Continue says why (%s)", async (place) => {
  tell("stopped", { stopped: { notStopped: [] } });
  const refused = "The run “Newsletter” works in the same folder";
  await openRunTab(
    {},
    vi.fn(() => Promise.resolve({ refused })),
  );
  if (place === "the controls") {
    await press(controls()!);
    await press(screen.getByRole("menuitem", { name: "Continue" }));
  } else {
    await press(strip().getByRole("button", { name: "Continue" }));
  }
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(refused);
});

test("a Continue that the server doesn't take is said, and can be tried again", async () => {
  tell("stopped", { stopped: { notStopped: [] } });
  const answer = await openRunTab(
    {},
    vi.fn(() => Promise.reject(new Error("Paseo is not reachable"))),
  );
  await press(strip().getByRole("button", { name: "Continue" }));
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Paseo is not reachable"));
  await press(strip().getByRole("button", { name: "Continue" }));
  expect(answer).toHaveBeenCalledTimes(2);
});

test("a stopped run names the agents that could not be stopped", async () => {
  tell("stopped", { stopped: { notStopped: ["Refine", "Explore"] } });
  await openRunTab();
  expect(screen.getByRole("status").textContent).toContain(
    "Could not be stopped, and may still be working: Refine, Explore",
  );
});

test("on a phone, the run is stopped from the outline, which says so too", async () => {
  tell("running");
  await openRunTab({ layout: { ...surfaceProps.layout, ...phone } });
  expect(controls()).toBeNull();
  await press(screen.getByRole("button", { name: "Back to the run" }));
  await press(controls()!);
  await press(screen.getByRole("menuitem", { name: "Stop run" }));
  tell("stopped", { stopped: { notStopped: [] } });
  expect(screen.getByRole("status")).toBeTruthy();
  await press(screen.getByRole("button", { name: "Refine, stopped" }));
  expect(screen.getByLabelText("Chat of agent-1")).toBeTruthy();
  expect(screen.getByRole("status")).toBeTruthy();
});

test("a finished run has no controls", async () => {
  const summary = {
    root: "/shop",
    ending: null,
    pr: null,
    branch: "points",
    briefing: "a.md",
    map: null,
    spec: "b.md",
    tickets: [],
  };
  tell("finished", { summary });
  await openRunTab();
  expect(controls()).toBeNull();
});
