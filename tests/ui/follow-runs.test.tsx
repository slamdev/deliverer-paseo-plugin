import type { PluginHostNavigationActions, PluginNotificationOpenContext } from "@getpaseo/plugin/client";
import { act, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { allRunsSubscription, type Standing } from "../../shared/run";
import { only } from "../only";
import { loadClientPart } from "./client-part";
import { renderInPaseo, surfaceProps, workspaceNames } from "./render";
import { Subscriptions } from "./subscriptions";

let server: Subscriptions;
let client: ReturnType<typeof loadClientPart>;

beforeEach(() => {
  server = new Subscriptions();
  client = loadClientPart(server);
});

const stand = (...runs: Standing[]) => server.send(allRunsSubscription, { runs });

const standing: Standing = { workspaceId: "workspace-1", stage: "Refine", state: "running", questions: 0 };

function drawBadge(workspaceId = "workspace-1") {
  const [badge] = client.badges;
  if (!badge) throw new Error("The plugin adds no badge");
  const answer = () => Promise.reject(new Error("The badge makes no calls"));
  renderInPaseo(<badge.Component {...surfaceProps} workspaceId={workspaceId} />, answer);
}

test.each<{ run: Partial<Standing>; badge: string; tone: string }>([
  { run: { stage: "Implement" }, badge: "Implement", tone: "muted" },
  { run: { state: "waiting", questions: 5 }, badge: "Refine · 5 questions", tone: "warning" },
  { run: { state: "waiting", questions: 1 }, badge: "Refine · 1 question", tone: "warning" },
  { run: { state: "waiting" }, badge: "Refine · reply", tone: "warning" },
  { run: { stage: "Tickets", state: "failed" }, badge: "Tickets failed", tone: "danger" },
  { run: { stage: "Tickets", state: "failed", questions: 2 }, badge: "Tickets failed · 2 questions", tone: "danger" },
  { run: { stage: "Spec", state: "stopped" }, badge: "Spec stopped", tone: "muted" },
  { run: { stage: "Rollout", state: "finished", ending: "shipped" }, badge: "Shipped", tone: "success" },
  { run: { stage: "Merge", state: "finished", ending: "closed" }, badge: "PR closed", tone: "muted" },
  {
    run: { stage: "Rollout", state: "finished", ending: "unverified" },
    badge: "Merged, rollout not verified",
    tone: "warning",
  },
  { run: { stage: "Rollout", state: "finished", ending: "failed" }, badge: "Merged, rollout failed", tone: "danger" },
  // Its agent has failed, and the run is not finished.
  { run: { stage: "Rollout", state: "failed" }, badge: "Rollout failed", tone: "danger" },
  // Without a forge.
  { run: { stage: "PR", state: "finished" }, badge: "Branch ready", tone: "success" },
  // Its file cannot be read.
  { run: { stage: "Run", state: "failed" }, badge: "Run failed", tone: "danger" },
  // The human goes on talking to the agents of a finished run.
  {
    run: { stage: "Rollout", state: "finished", ending: "shipped", questions: 1 },
    badge: "Shipped",
    tone: "success",
  },
  // An agent of an earlier stage asks, because the human wrote to it.
  { run: { stage: "Implement", questions: 1 }, badge: "Implement · 1 question", tone: "warning" },
])("the badge says “$badge”", ({ run, badge, tone }) => {
  stand({ ...standing, ...run });
  drawBadge();
  expect(screen.getByLabelText(`${tone} badge`).textContent).toBe(badge);
});

test("a workspace without a run has no badge, until one starts there", () => {
  stand({ ...standing, workspaceId: "workspace-2" });
  drawBadge();
  expect(screen.queryByText(/Refine/)).toBeNull();
  stand({ ...standing, workspaceId: "workspace-2" }, standing);
  expect(screen.getByText("Refine")).toBeTruthy();
  stand({ ...standing, stage: "Spec" });
  expect(screen.getByText("Spec")).toBeTruthy();
});

test("a change of one run leaves the others as they were", () => {
  const other = { ...standing, workspaceId: "workspace-2", stage: "Spec", childWorkspaces: ["workspace-9"] };
  stand(standing, other);
  server.send(allRunsSubscription, { runs: [{ ...standing, stage: "Trim" }], isChange: true });
  drawBadge();
  expect(screen.getByText("Trim")).toBeTruthy();
  drawBadge("workspace-2");
  expect(screen.getByText("Spec")).toBeTruthy();
  drawBadge("workspace-9");
  expect(screen.getByText("Part of a run")).toBeTruthy();
});

// Paseo throws when a workspace gets the same button twice.
test("only a workspace with a run has the header button, which opens the Run tab", async () => {
  expect(client.headerButtons.size).toBe(0);
  stand(standing);
  stand({ ...standing, state: "waiting" }, { ...standing, workspaceId: "workspace-2" });
  expect([...client.headerButtons.keys()]).toEqual(["workspace-1", "workspace-2"]);
  const behavior = client.headerButtons.get("workspace-2")?.behavior;
  if (behavior?.kind !== "action") throw new Error("The button opens something of its own");
  await behavior.onPress();
  expect(client.open).toHaveBeenCalledExactlyOnceWith("workspace-2", { panelId: "run" });
});

test("goes on after a restart of Paseo", async () => {
  stand(standing);
  drawBadge();
  await act(async () => server.stopPlugin());
  expect(screen.getByText("Refine")).toBeTruthy();

  stand({ ...standing, stage: "Spec" }, { ...standing, workspaceId: "workspace-2" });
  await act(async () => server.reconnect());
  expect(screen.getByText("Spec")).toBeTruthy();
  expect([...client.headerButtons.keys()]).toEqual(["workspace-1", "workspace-2"]);
});

function tap(data: PluginNotificationOpenContext["event"]["data"]) {
  const openWorkspace = vi.fn<PluginHostNavigationActions["openWorkspace"]>();
  const context = only<PluginNotificationOpenContext>("notification", {
    event: { type: "opened", notificationId: "notification-1", data },
    navigation: { openWorkspace, openAgent() {} },
  });
  const [handler] = client.notificationHandlers;
  return { openWorkspace, opened: Promise.resolve().then(() => handler?.(context)) };
}

test("a tap on a notification opens the Run tab of its run", async () => {
  const { openWorkspace, opened } = tap({ workspaceId: "workspace-2" });
  await opened;
  expect(openWorkspace).toHaveBeenCalledExactlyOnceWith({ workspaceId: "workspace-2" });
  expect(client.open).toHaveBeenCalledExactlyOnceWith("workspace-2", { panelId: "run" });
});

// Paseo then follows the notification's own target.
test("a tap on a notification that this version doesn't know is left to Paseo", async () => {
  await expect(tap({ run: "run-1" }).opened).rejects.toThrow();
});

const withChild: Standing = { ...standing, childWorkspaces: ["workspace-8", "workspace-9"] };

// It has no state of its own: the badge of the run's workspace says where the run stands.
test("the badge of a child workspace names its run", () => {
  workspaceNames.set("workspace-1", "Newsletter");
  stand(withChild);
  drawBadge("workspace-9");
  expect(screen.getByLabelText("muted badge").textContent).toBe("Part of Newsletter");
});

test("the badge of a child workspace says so too when the run's workspace is archived", () => {
  stand(withChild);
  drawBadge("workspace-9");
  expect(screen.getByLabelText("muted badge").textContent).toBe("Part of a run");
});

test("the header button of a child workspace opens the Run tab of its run", () => {
  stand(standing);
  stand(withChild);
  stand(withChild);
  expect([...client.headerButtons.keys()]).toEqual(["workspace-1", "workspace-8", "workspace-9"]);
  const behavior = client.headerButtons.get("workspace-9")?.behavior;
  if (behavior?.kind !== "popover") throw new Error("Only what a button shows can go to another workspace");
  const openWorkspace = vi.fn<PluginHostNavigationActions["openWorkspace"]>();
  const props = { ...surfaceProps, context: "workspace", workspaceId: "workspace-9", close() {} } as const;
  const answer = () => Promise.reject(new Error("The button makes no calls"));
  renderInPaseo(<behavior.Content {...props} navigation={{ openWorkspace, openAgent() {} }} />, answer);
  expect(openWorkspace).toHaveBeenCalledExactlyOnceWith({ workspaceId: "workspace-1" });
  expect(client.open).toHaveBeenCalledExactlyOnceWith("workspace-1", { panelId: "run" });
});
