import type { AgentToolContext } from "@getpaseo/plugin/server";
import { afterEach, expect, test, vi } from "vitest";
import { createPings, createPingTool } from "../../server/ping";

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

// Paseo knows agents that belong to no workspace. Such a ping has no panel to appear in, so the agent is told.
test("refuses a ping from an agent without a workspace", async () => {
  const caller = { ...agent, workspaceId: null };
  const context = { agent: caller } as AgentToolContext;

  expect(await createPingTool(createPings()).execute({ message: "Login works" }, context)).toEqual({
    isError: true,
    text: "Not shown: this agent belongs to no workspace, and pings appear in a workspace's panel.",
  });
});
