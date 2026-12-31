import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test } from "vitest";
import { runSubscription, type UnreadableRun } from "../../shared/run";
import { loadClientPart, submit } from "./client-part";
import { noPaseo, panelProps, renderInPaseo, surfaceProps } from "./render";
import { Subscriptions } from "./subscriptions";

const newer = {
  title: "A newer version of the plugin stored this run",
  detail: "It has format 2, and this version reads format 1. Update the plugin, and the run is there again.",
  inSettings: false,
};
const unreadable: UnreadableRun = {
  reasons: [newer],
  agents: [
    { id: "agent-1", name: "Refine", depth: 0 },
    { id: "agent-2", name: "Implement", depth: 0 },
    { id: "agent-3", name: "Sign up", depth: 1 },
  ],
};

let client: ReturnType<typeof loadClientPart>;
let server: Subscriptions;
let workspaceId: string;
let tests = 0;

beforeEach(() => {
  server = new Subscriptions();
  client = loadClientPart(server);
  // The plugin remembers a start for its workspace, also from one test to the next.
  workspaceId = `unreadable-${++tests}`;
});

const tell = (run: UnreadableRun) => server.send(runSubscription, { run: null, unreadable: run });

function openRunTab(compact = false) {
  const RunTab = client.panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  const layout = { ...surfaceProps.layout, compact };
  const answer = () => Promise.reject(new Error("The tab makes no calls"));
  renderInPaseo(<RunTab {...panelProps} layout={layout} workspaceId={workspaceId} />, answer, noPaseo, server);
}

const shownChat = () => screen.queryByLabelText(/^Chat of /)?.getAttribute("aria-label");
const agents = () => within(screen.getByRole("list", { name: "Agents of this run" })).getAllByRole("button");
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("shows why, and the chats of the run's agents", async () => {
  tell(unreadable);
  openRunTab();
  expect(await screen.findByText("This run cannot be read")).toBeTruthy();
  expect(screen.getByText(newer.title)).toBeTruthy();
  expect(screen.getByText(newer.detail)).toBeTruthy();
  expect(agents().map(({ textContent }) => textContent)).toEqual(["Refine", "Implement", "Sign up"]);
  // The last one that the plugin itself started is where the run stood.
  expect(shownChat()).toBe("Chat of agent-2");
  expect(screen.getByLabelText("Reduced message box").getAttribute("placeholder")).toBe("Message Implement");

  press("Refine");
  expect(shownChat()).toBe("Chat of agent-1");
  press("Sign up");
  expect(shownChat()).toBe("Chat of agent-3");
  expect(screen.getByLabelText("Reduced message box").getAttribute("placeholder")).toBe("Message Sign up");
  expect(screen.getByRole("button", { current: true }).textContent).toBe("Sign up");
});

test("shows no stages and no controls", async () => {
  tell(unreadable);
  openRunTab();
  await screen.findByText("This run cannot be read");
  expect(screen.queryByRole("group", { name: "Run outline" })).toBeNull();
  expect(screen.queryByText(/not started/)).toBeNull();
  expect(screen.getAllByRole("button")).toEqual(agents());
});

test("a phone has the reason with the agents, and each chat a way back to them", async () => {
  tell(unreadable);
  openRunTab(true);
  expect(await screen.findByText(newer.title)).toBeTruthy();
  expect(shownChat()).toBeUndefined();
  press("Refine");
  expect(shownChat()).toBe("Chat of agent-1");
  expect(screen.queryByText(newer.title)).toBeNull();
  press("Back to the run");
  expect(screen.getByText(newer.title)).toBeTruthy();
  expect(agents()).toHaveLength(3);
});

// An agent that builds goes on starting child agents.
test("keeps the chat when another agent joins", async () => {
  tell({ ...unreadable, agents: unreadable.agents.slice(0, 2) });
  openRunTab();
  await screen.findByText(newer.title);
  press("Refine");
  tell(unreadable);
  expect(agents()).toHaveLength(3);
  expect(shownChat()).toBe("Chat of agent-1");
});

test("shows the reasons alone when there are no agents", async () => {
  const cannotList = { title: "Paseo could not list the agents of this run", detail: "Timed out", inSettings: false };
  tell({ reasons: [newer, cannotList], agents: [] });
  openRunTab();
  expect(await screen.findByText("Timed out")).toBeTruthy();
  expect(screen.getByText(newer.title)).toBeTruthy();
  expect(shownChat()).toBeUndefined();
});

test("keeps the work of a /deliver that was refused there", async () => {
  tell(unreadable);
  const title = "This workspace already has a run";
  const refuse = async () => ({ reasons: [{ title, detail: "", inSettings: false }] });
  submit(client.commands.get("deliver"), "Something else", workspaceId, refuse as never);
  openRunTab();
  expect(await screen.findByText("Something else")).toBeTruthy();
  expect(await screen.findByText("This run cannot be read")).toBeTruthy();
  press("Dismiss");
  expect(screen.queryByText("Something else")).toBeNull();
  expect(shownChat()).toBe("Chat of agent-2");
});
