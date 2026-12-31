import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, fireEvent, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { caughtCommandsSubscription } from "../../shared/deliver";
import { type Reason, runSubscription, startRunRpc } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { noPaseo, panelProps, renderInPaseo } from "./render";
import { Subscriptions } from "./subscriptions";

const work = "Visitors book a table";
const DRAFT = "paseo/draft";
const RUN = "deliverer/run";

let server: Subscriptions;
let client: ReturnType<typeof loadClientPart>;
let workspaceId: string;
let tests = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  server = new Subscriptions();
  client = loadClientPart(server);
  client.rpc.mockResolvedValue({ reasons: [] });
  // The plugin remembers a start for its workspace, also from one test to the next.
  workspaceId = `new-${++tests}`;
});
afterEach(() => void vi.useRealTimers());

const tellOfCommand = () => server.send(caughtCommandsSubscription, { workspaceId, work });

test("a caught command starts the run, and the Run tab takes the place of the draft", () => {
  client.addTab(workspaceId, DRAFT);
  tellOfCommand();
  expect(client.rpc).toHaveBeenCalledExactlyOnceWith(startRunRpc, { workspaceId, work });
  expect(client.panelsIn(workspaceId)).toEqual([RUN]);
});

// Paseo can open it after the app has heard of the command.
test("waits for a draft that comes late, and starts one run", () => {
  tellOfCommand();
  client.addTab(workspaceId, "paseo/files");
  expect(client.rpc).not.toHaveBeenCalled();
  vi.advanceTimersByTime(3000);
  client.addTab(workspaceId, DRAFT);
  expect(client.rpc).toHaveBeenCalledExactlyOnceWith(startRunRpc, { workspaceId, work });
  expect(client.panelsIn(workspaceId)).toEqual(["paseo/files", RUN]);

  client.addTab(workspaceId, DRAFT);
  expect(client.rpc).toHaveBeenCalledOnce();
  expect(client.panelsIn(workspaceId)).toEqual(["paseo/files", RUN, DRAFT]);
});

// As on another device of the human, where a draft can still be opened much later.
test("without a draft, nothing is started, opened or closed", () => {
  client.addTab(workspaceId, "paseo/agent");
  client.addTab("other", DRAFT);
  tellOfCommand();
  vi.advanceTimersByTime(60_000);
  client.addTab(workspaceId, DRAFT);
  expect(client.rpc).not.toHaveBeenCalled();
  expect(client.panelsIn(workspaceId)).toEqual(["paseo/agent", DRAFT]);
  expect(client.panelsIn("other")).toEqual([DRAFT]);
});

test("other tabs stay open, also a draft in another workspace", () => {
  client.addTab("other", DRAFT);
  client.addTab(workspaceId, "paseo/terminal");
  client.addTab(workspaceId, DRAFT);
  client.addTab(workspaceId, "paseo/files");
  tellOfCommand();
  expect(client.panelsIn(workspaceId)).toEqual(["paseo/terminal", "paseo/files", RUN]);
  expect(client.panelsIn("other")).toEqual([DRAFT]);
});

test("a refused start shows the reasons and the work, and can be started again", async () => {
  const reason: Reason = { title: "The Default row is not set", detail: "Choose its provider.", inSettings: true };
  client.rpc.mockResolvedValue({ reasons: [reason] });
  server.send(runSubscription, { run: null });
  client.addTab(workspaceId, DRAFT);
  tellOfCommand();

  const answer = vi.fn(async (..._call: unknown[]) => ({ reasons: [] }));
  const RunTab = client.panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  renderInPaseo(<RunTab {...panelProps} workspaceId={workspaceId} />, answer, noPaseo, server);
  await act(async () => {});
  expect(screen.getByText("The run did not start")).toBeTruthy();
  expect(screen.getByText(reason.title)).toBeTruthy();
  expect(screen.getByText(work)).toBeTruthy();

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start again" })));
  expect(answer).toHaveBeenCalledExactlyOnceWith("run.start", { workspaceId, work });
  expect(screen.getByText("Starting Refine…")).toBeTruthy();
});

test("hears of commands again after a restart of Paseo", async () => {
  // The page is connected.
  await act(async () => {});
  server.stopPlugin();
  server.reconnect();
  await act(async () => {});
  client.addTab(workspaceId, DRAFT);
  tellOfCommand();
  expect(client.rpc).toHaveBeenCalledExactlyOnceWith(startRunRpc, { workspaceId, work });
});
