import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, fireEvent, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { type RunView, runSubscription } from "../../shared/run";
import { loadClientPart, submit } from "./client-part";
import { noPaseo, panelProps, renderInPaseo } from "./render";
import { Subscriptions } from "./subscriptions";

const work = "Visitors leave their address to get the newsletter";
const refine = { id: "agent-1", startedWith: work, created: true, error: null, round: null };

function run(...agents: RunView["stages"][number]["agents"]): RunView {
  const later = ["Spec", "Tickets", "Implement", "PR"].map((name) => ({ name, agents: [] }));
  return { work, stages: [{ name: "Refine", agents }, ...later] };
}

let client: ReturnType<typeof loadClientPart>;
let server: Subscriptions;
let workspaceId: string;
let tests = 0;

beforeEach(() => {
  client = loadClientPart();
  server = new Subscriptions();
  // The plugin remembers a start for its workspace, also from one test to the next.
  workspaceId = `workspace-${++tests}`;
});

function openRunTab() {
  const RunTab = client.panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  const noAnswer = () => Promise.reject(new Error("The tab makes no calls"));
  renderInPaseo(<RunTab {...panelProps} workspaceId={workspaceId} />, noAnswer, noPaseo, server);
}

const deliver = (args: string, rpc: (...call: unknown[]) => Promise<unknown>) =>
  submit(client.commands.get("deliver"), args, workspaceId, rpc as never);

// The command opens the tab before the server has answered, and the run then takes its place.
test("shows that Refine is starting with the typed work, and then the run", async () => {
  const start = vi.fn(async () => ({ refused: null }));
  expect(deliver(`simple ${work}\n\n- also on phones`, start)).toHaveBeenCalledWith({ panelId: "run" });
  openRunTab();
  expect(screen.getByText("Starting Refine…")).toBeTruthy();
  expect(screen.getByText(/also on phones/)).toBeTruthy();
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "run.start" }), {
    workspaceId,
    route: "simple",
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

// All five stages from the start, so that the human sees what is still to come.
test("lists every stage beside the chat of Refine's agent", async () => {
  server.send(runSubscription, { run: run(refine) });
  openRunTab();
  expect(await screen.findByLabelText("Chat of agent-1")).toBeTruthy();
  const outline = screen.getByRole("list", { name: "Run outline" });
  const stages = [...outline.querySelectorAll('[role="listitem"]')].map(({ textContent }) => textContent);
  expect(stages).toEqual(["Refine", "Specnot started", "Ticketsnot started", "Implementnot started", "PRnot started"]);
  // Paseo's whole message box would offer to change the agent's model.
  expect(screen.getByPlaceholderText("Message Refine")).toBeTruthy();
  expect(server.inputs(runSubscription)).toEqual([{ workspaceId }]);
});

// Before the first answer, nothing claims that there is no run.
test("shows that it is loading, and then how to start a run", async () => {
  openRunTab();
  expect(screen.getByText("Loading file...")).toBeTruthy();
  expect(screen.queryByText("No run here yet")).toBeNull();

  server.send(runSubscription, { run: null });
  expect(screen.getByText("No run here yet")).toBeTruthy();
  expect(screen.getByText(/\/deliver simple <work>/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open the settings" }));
  expect(client.openSettings).toHaveBeenCalledExactlyOnceWith("settings");
});

// Paseo has emptied the message box by then, so the tab is all that still has the text.
test("says why a run could not start, and keeps the typed work", async () => {
  server.send(runSubscription, { run: null });
  deliver(`simple ${work}`, async () => ({ refused: "The Default row is not set." }));
  openRunTab();
  expect(await screen.findByText("The run did not start")).toBeTruthy();
  expect(screen.getByText("The Default row is not set.")).toBeTruthy();
  expect(screen.getByText(work)).toBeTruthy();
  expect(screen.queryByText("Starting Refine…")).toBeNull();
});

test("says why the call for a run failed", async () => {
  server.send(runSubscription, { run: null });
  deliver(`simple ${work}`, () => Promise.reject(new Error("The plugin stopped")));
  openRunTab();
  expect(await screen.findByText("The plugin stopped")).toBeTruthy();
  expect(screen.getByText(work)).toBeTruthy();
});

// The workspace has its run already, which stays within reach.
test("leads from a start that failed to the run that is there", async () => {
  server.send(runSubscription, { run: run(refine) });
  deliver("simple Something else", async () => ({ refused: "This workspace already has a run." }));
  openRunTab();
  expect(await screen.findByText("This workspace already has a run.")).toBeTruthy();
  expect(screen.getByText("Something else")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Show the run" }));
  expect(screen.getByLabelText("Chat of agent-1")).toBeTruthy();
});

test.each([work, `complex ${work}`])("a command without a route it knows starts nothing: %s", async (args) => {
  const start = vi.fn(async () => ({ refused: null }));
  expect(deliver(args, start)).toHaveBeenCalledOnce();
  openRunTab();
  expect(screen.getByText("The run did not start")).toBeTruthy();
  expect(screen.getByText(/\/deliver simple <work>/)).toBeTruthy();
  expect(screen.getByText(args)).toBeTruthy();
  expect(start).not.toHaveBeenCalled();
});

// Paseo shows the error as a toast. There is no text to lose.
test.each(["", "simple"])('a command without work only gives a hint: "%s"', (args) => {
  expect(() => deliver(args, async () => ({ refused: null }))).toThrow("/deliver simple <work>");
});

test("says why Refine could not be started", async () => {
  server.send(runSubscription, { run: run({ ...refine, created: false, error: "spawn claude ENOENT" }) });
  openRunTab();
  expect(await screen.findByText("Refine could not be started")).toBeTruthy();
  expect(screen.getByText("spawn claude ENOENT")).toBeTruthy();
  expect(screen.queryByLabelText("Chat of agent-1")).toBeNull();
});

// A reload of the plugin closes the subscription, for example.
test("shows that the run could not be loaded, and tries again", async () => {
  openRunTab();
  server.fail(runSubscription, "The plugin stopped");
  expect(screen.getByText("Could not load the run")).toBeTruthy();
  expect(screen.getByText("The plugin stopped")).toBeTruthy();

  server.send(runSubscription, { run: run(refine) });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(screen.getByLabelText("Chat of agent-1")).toBeTruthy();
  expect(screen.queryByText("Could not load the run")).toBeNull();
});
