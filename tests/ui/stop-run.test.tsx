import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, fireEvent, screen } from "@testing-library/react";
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

function tell(state: AgentView["state"], more: Partial<RunView> = {}): void {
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
    children: [],
  };
  const stages = [{ name: "Refine", state, agents: [refine] }];
  act(() => server.send(runSubscription, { run: { work, stages, summary: null, ...more } }));
}

const phone = { compact: true, platform: "web" as const };

async function openRunTab(props: Partial<PluginWorkspacePanelProps> = {}, answer = vi.fn(async () => ({}))) {
  const RunTab = loadClientPart().panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  await act(async () => renderInPaseo(<OpenPanel Component={RunTab} {...props} />, answer, noPaseo, server));
  return answer;
}

const controls = () => screen.queryByRole("button", { name: "Run controls" });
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
  expect(screen.getByRole("status").textContent).toBe("This run is stopped. Its agents still answer what you write.");
  expect(screen.getByRole("button", { name: "Refine, stopped" })).toBeTruthy();
  expect(screen.getByPlaceholderText("Message Refine")).toBeTruthy();
  expect(controls()).toBeNull();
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
  const summary = { root: "/shop", pr: null, branch: "points", briefing: "a.md", map: null, spec: "b.md", tickets: [] };
  tell("finished", { summary });
  await openRunTab();
  expect(controls()).toBeNull();
});
