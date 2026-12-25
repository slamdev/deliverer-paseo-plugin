import { afterEach, expect, test, vi } from "vitest";
import { createPings } from "../../server/ping";

const agent = { id: "agent-1", title: "Fix the login" };

afterEach(() => {
  vi.useRealTimers();
});

// Two workspaces work in parallel: neither sees the other's pings.
test("shows a ping only in its own workspace", () => {
  const pings = createPings();
  pings.add({ workspaceId: "login", agent, message: "Login works" });
  pings.add({ workspaceId: "search", agent, message: "Search works" });

  expect(pings.list("login").map(({ message }) => message)).toEqual(["Login works"]);
  expect(pings.list("search").map(({ message }) => message)).toEqual(["Search works"]);
});

// The latest ping is on top, with the agent and the time it was sent.
test("lists the newest ping first", () => {
  vi.useFakeTimers({ now: new Date("2026-12-25T09:00:00Z") });
  const pings = createPings();
  pings.add({ workspaceId: "login", agent, message: "Tests written" });
  vi.setSystemTime(new Date("2026-12-25T09:05:00Z"));
  pings.add({ workspaceId: "login", agent: { id: "agent-2", title: null }, message: "Tests pass" });

  expect(pings.list("login")).toEqual([
    expect.objectContaining({
      message: "Tests pass",
      agent: { id: "agent-2", title: null },
      sentAt: "2026-12-25T09:05:00.000Z",
    }),
    expect.objectContaining({ message: "Tests written", agent, sentAt: "2026-12-25T09:00:00.000Z" }),
  ]);
});
