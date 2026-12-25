import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { PingPanel } from "../../client/ping";
import { panelProps, renderInPaseo } from "./render";

const written = {
  id: "ping-1",
  message: "Tests written",
  agent: { id: "agent-1", title: "Fix the login" },
  sentAt: "2026-12-25T09:12:00.000Z",
};
const passed = {
  id: "ping-2",
  message: "Tests pass",
  agent: { id: "agent-2", title: null },
  sentAt: "2026-12-25T09:47:00.000Z",
};

// Each ping shows its message, agent and time, in the server's order. An agent without a title shows its ID.
test("lists the workspace's pings", async () => {
  const answer = vi.fn(async () => ({ pings: [passed, written] }));
  renderInPaseo(<PingPanel {...panelProps} />, answer);

  const messages = await screen.findAllByText(/^Tests/);
  expect(messages.map((message) => message.textContent)).toEqual(["Tests pass", "Tests written"]);
  expect(screen.getByText(/agent-2.*9:47/)).toBeTruthy();
  expect(screen.getByText(/Fix the login.*9:12/)).toBeTruthy();
  expect(answer).toHaveBeenCalledExactlyOnceWith("ping.list", { workspaceId: "workspace-1" });
});

// Until the first reply, nothing claims that there are no pings.
test("shows that it is loading", async () => {
  const reply = Promise.withResolvers<unknown>();
  renderInPaseo(<PingPanel {...panelProps} />, () => reply.promise);
  expect(screen.getByText("Loading file...")).toBeTruthy();
  expect(screen.queryByText("No pings yet")).toBeNull();

  reply.resolve({ pings: [passed] });
  expect(await screen.findByText("Tests pass")).toBeTruthy();
  expect(screen.queryByText("Loading file...")).toBeNull();
});

// A reply without pings looks different from loading and from an error.
test("says that there are no pings yet", async () => {
  renderInPaseo(<PingPanel {...panelProps} />, async () => ({ pings: [] }));
  expect(await screen.findByText("No pings yet")).toBeTruthy();
});

// A server that cannot answer: the panel says so at once, and Refresh recovers.
test("shows an error, and the pings after a Refresh that works", async () => {
  const answer = vi
    .fn(async (): Promise<unknown> => ({ pings: [passed] }))
    .mockRejectedValueOnce(new Error("The plugin stopped"));
  renderInPaseo(<PingPanel {...panelProps} />, answer);
  expect(await screen.findByText("Could not load the pings")).toBeTruthy();
  expect(screen.getByText("The plugin stopped")).toBeTruthy();
  expect(screen.queryByText("No pings yet")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByText("Tests pass")).toBeTruthy();
  expect(screen.queryByText("Could not load the pings")).toBeNull();
});

// Refresh asks the server again, and cannot be pressed twice while it does.
test("shows a new ping after Refresh", async () => {
  const reply = Promise.withResolvers<unknown>();
  const answer = vi.fn(() => reply.promise).mockResolvedValueOnce({ pings: [written] });
  renderInPaseo(<PingPanel {...panelProps} />, answer);
  await screen.findByText("Tests written");

  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).toHaveProperty("disabled", true));
  expect(screen.getByText("Tests written")).toBeTruthy();

  reply.resolve({ pings: [passed, written] });
  expect(await screen.findByText("Tests pass")).toBeTruthy();
  expect(answer).toHaveBeenCalledTimes(2);
});

// A Refresh that fails keeps what the last one showed.
test("keeps the pings when a Refresh fails", async () => {
  const answer = vi
    .fn(() => Promise.reject<unknown>(new Error("The plugin stopped")))
    .mockResolvedValueOnce({ pings: [passed] });
  renderInPaseo(<PingPanel {...panelProps} />, answer);
  await screen.findByText("Tests pass");

  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByText("Could not load the pings")).toBeTruthy();
  expect(screen.getByText("Tests pass")).toBeTruthy();
});

// The same without pings: an error does not claim that there are none.
test("does not say that there are no pings when a Refresh fails", async () => {
  const answer = vi
    .fn(() => Promise.reject<unknown>(new Error("The plugin stopped")))
    .mockResolvedValueOnce({ pings: [] });
  renderInPaseo(<PingPanel {...panelProps} />, answer);
  await screen.findByText("No pings yet");

  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByText("Could not load the pings")).toBeTruthy();
  expect(screen.queryByText("No pings yet")).toBeNull();
});

// There are no live updates, and Refresh reaches a Paseo on this machine without internet.
test("asks again only on Refresh, also offline", async () => {
  const answer = vi.fn(async () => ({ pings: [passed] }));
  renderInPaseo(<PingPanel {...panelProps} />, answer);
  await screen.findByText("Tests pass");

  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  window.dispatchEvent(new Event("offline"));
  window.dispatchEvent(new Event("online"));
  // Time for a call that must not come.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(answer).toHaveBeenCalledTimes(1);

  window.dispatchEvent(new Event("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
  window.dispatchEvent(new Event("online"));
});

// Client and server drifted apart: Paseo's own `useRpc` rejects the reply.
test("does not show a reply that breaks the contract", async () => {
  renderInPaseo(<PingPanel {...panelProps} />, async () => ({ pings: [{ ...passed, agent: "agent-2" }] }));
  expect(await screen.findByText("Could not load the pings")).toBeTruthy();
  expect(screen.queryByText("Tests pass")).toBeNull();
});
