import type { PluginHostNavigationActions, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { type Reason, type RunView, runSubscription } from "../../shared/run";
import { loadClientPart, submit } from "./client-part";
import { copyText, toast } from "./paseo-ui";
import { noPaseo, panelProps, renderInPaseo } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

const work = "Visitors leave their address to get the newsletter";
const run: RunView = {
  work: "Visitors book a table",
  summary: null,
  stages: [
    {
      name: "Refine",
      state: "running",
      agents: [
        {
          id: "agent-1",
          name: "Refine",
          startedWith: "Visitors book a table",
          skills: triedSkills,
          created: true,
          state: "running",
          failure: [],
          round: null,
          sentRounds: [],
          children: [],
        },
      ],
    },
  ],
};
const noModel: Reason = {
  title: "Default: this model is no longer offered",
  detail: "The Default row is set to “Sonnet 5.1”. Choose another model.",
  inSettings: true,
};
const onDefaultBranch: Reason = {
  title: "This workspace is on the default branch",
  detail: "Create a new workspace.",
  inSettings: false,
};
const hasRun: Reason = { title: "This workspace already has a run", detail: "", inSettings: false };

let client: ReturnType<typeof loadClientPart>;
let server: Subscriptions;
let workspaceId: string;
let tests = 0;

beforeEach(() => {
  vi.clearAllMocks();
  server = new Subscriptions();
  client = loadClientPart(server);
  // The plugin remembers a start for its workspace, also from one test to the next.
  workspaceId = `refused-${++tests}`;
});

const refusedFor = (...reasons: Reason[]) => vi.fn(async (..._call: unknown[]) => ({ reasons }));

const deliver = (args: string, answer: (...call: unknown[]) => Promise<unknown>) =>
  submit(client.commands.get("deliver"), args, workspaceId, answer as never);

const openWorkspace = vi.fn<PluginHostNavigationActions["openWorkspace"]>();

function openRunTab(answer: (method: string, input: unknown) => Promise<unknown>) {
  const RunTab = client.panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  const props = { ...panelProps, workspaceId, navigation: { openWorkspace, openAgent() {} } };
  renderInPaseo(<RunTab {...props} />, answer, noPaseo, server);
}

const press = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

test("shows every reason with its way to repair it, and the typed work", async () => {
  server.send(runSubscription, { run: null });
  deliver(work, refusedFor(noModel, onDefaultBranch));
  openRunTab(refusedFor());
  expect(await screen.findByText("The run did not start")).toBeTruthy();
  for (const { title, detail } of [noModel, onDefaultBranch]) {
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(detail)).toBeTruthy();
  }
  expect(screen.getByText(work)).toBeTruthy();
  expect(screen.queryByText("Starting Refine…")).toBeNull();

  // One button only, because the default branch isn't repaired in the settings.
  await press("Open the settings");
  expect(client.openSettings).toHaveBeenCalledExactlyOnceWith("settings");
});

// The first press finds a reason left, the second none.
test("starts again with the same work, and checks everything anew", async () => {
  server.send(runSubscription, { run: null });
  deliver(work, refusedFor(noModel, onDefaultBranch));
  const again = refusedFor(onDefaultBranch);
  openRunTab(again);
  await screen.findByText(noModel.title);

  await press("Start again");
  expect(again).toHaveBeenCalledExactlyOnceWith("run.start", { workspaceId, work });
  expect(screen.queryByText(noModel.title)).toBeNull();
  expect(screen.getByText(onDefaultBranch.title)).toBeTruthy();

  again.mockResolvedValueOnce({ reasons: [] });
  await press("Start again");
  expect(screen.getByText("Starting Refine…")).toBeTruthy();
  server.send(runSubscription, { run: { ...run, work } });
  expect(screen.getByLabelText("Chat of agent-1")).toBeTruthy();
  expect(
    screen.queryByText(
      "This workspace already has a run. New work needs a new workspace with the isolation “New worktree”.",
    ),
  ).toBeNull();
});

test("says why the call for a run failed, and can try again", async () => {
  server.send(runSubscription, { run: null });
  deliver(work, () => Promise.reject(new Error("The plugin stopped")));
  openRunTab(refusedFor());
  expect(await screen.findByText("The plugin stopped")).toBeTruthy();
  expect(screen.getByText(work)).toBeTruthy();
  await press("Start again");
  expect(screen.getByText("Starting Refine…")).toBeTruthy();
});

// No word has a meaning of its own, whether it is the first or the only one.
test.each([
  [work, work],
  [` ${work}\n`, work],
  [`simple ${work}`, `simple ${work}`],
  [`Complex ${work}`, `Complex ${work}`],
  ["simple", "simple"],
])('starts a run at once with all that follows the command: "%s"', async (args, typed) => {
  const start = refusedFor();
  expect(deliver(args, start)).toHaveBeenCalledExactlyOnceWith({ panelId: "run" });
  const rpc = expect.objectContaining({ name: "run.start" });
  expect(start).toHaveBeenCalledExactlyOnceWith(rpc, { workspaceId, work: typed });
  openRunTab(start);
  expect(screen.getByText("Starting Refine…")).toBeTruthy();
  expect(screen.getByText(typed)).toBeTruthy();
});

// Paseo shows the error as a toast. There is no text to lose.
test.each(["", " "])('a command without work only gives a hint: "%s"', (args) => {
  const start = refusedFor();
  expect(() => deliver(args, start)).toThrow("Say what to deliver: /deliver <work>");
  expect(start).not.toHaveBeenCalled();
});

test("keeps the typed work above the run that is there", async () => {
  server.send(runSubscription, { run });
  deliver(work, refusedFor(hasRun));
  openRunTab(refusedFor());
  expect(await screen.findByLabelText("Chat of agent-1")).toBeTruthy();
  expect(
    await screen.findByText(
      "This workspace already has a run. New work needs a new workspace with the isolation “New worktree”.",
    ),
  ).toBeTruthy();
  expect(screen.getByText(work)).toBeTruthy();
  expect(screen.queryByText("The run did not start")).toBeNull();

  await press("Copy");
  expect(copyText).toHaveBeenCalledExactlyOnceWith(work);
  expect(toast.show).toHaveBeenCalledExactlyOnceWith("Copied");

  await press("Dismiss");
  expect(screen.queryByText(work)).toBeNull();
  expect(screen.getByLabelText("Chat of agent-1")).toBeTruthy();
});

// The connection was lost after the server had the call, and it started the run all the same.
test("says nothing of a failed call when the run that is there has the same work", async () => {
  server.send(runSubscription, { run: null });
  deliver(work, () => Promise.reject(new Error("Paseo is not reachable")));
  openRunTab(refusedFor());
  expect(await screen.findByText("Paseo is not reachable")).toBeTruthy();
  server.send(runSubscription, { run: { ...run, work } });
  expect(await screen.findByLabelText("Chat of agent-1")).toBeTruthy();
  expect(
    screen.queryByText(
      "This workspace already has a run. New work needs a new workspace with the isolation “New worktree”.",
    ),
  ).toBeNull();
});

// The run with that work can be long over.
test("says that the workspace has a run also when the same work is typed again", async () => {
  server.send(runSubscription, { run: { ...run, work } });
  deliver(work, refusedFor(hasRun));
  openRunTab(refusedFor());
  expect(
    await screen.findByText(
      "This workspace already has a run. New work needs a new workspace with the isolation “New worktree”.",
    ),
  ).toBeTruthy();
});

test.each([
  { how: "worked", answer: refusedFor() },
  { how: "lost its answer", answer: () => Promise.reject(new Error("Paseo is not reachable")) },
])("a tab that is opened again knows nothing more of a start that $how", async ({ answer }) => {
  server.send(runSubscription, { run: { ...run, work } });
  deliver(work, answer);
  openRunTab(refusedFor());
  await screen.findByLabelText("Chat of agent-1");
  await act(async () => {});
  cleanup();
  server.stopPlugin();
  openRunTab(refusedFor());
  await act(async () => {});
  expect(screen.getByText("Loading file...")).toBeTruthy();
});

test("says when the typed work could not be copied", async () => {
  server.send(runSubscription, { run });
  deliver(work, refusedFor(hasRun));
  openRunTab(refusedFor());
  await screen.findByText(work);
  copyText.mockRejectedValueOnce(new Error("Copying is not allowed here"));
  await press("Copy");
  expect(toast.error).toHaveBeenCalledExactlyOnceWith("Copying is not allowed here");
  expect(screen.getByText(work)).toBeTruthy();
});

test("in a child workspace, leads to the run that it belongs to", async () => {
  server.send(runSubscription, { run: null });
  const title = "This workspace belongs to the run “Newsletter”";
  deliver(work, refusedFor({ title, detail: "", inSettings: false, run: "workspace-1" }, onDefaultBranch));
  openRunTab(refusedFor());
  expect(await screen.findByText(title)).toBeTruthy();
  await press("Open the run");
  expect(openWorkspace).toHaveBeenCalledExactlyOnceWith({ workspaceId: "workspace-1" });
  expect(client.open).toHaveBeenCalledExactlyOnceWith("workspace-1", { panelId: "run" });
});
