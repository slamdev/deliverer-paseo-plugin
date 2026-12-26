import { runSubscription, startRunRpc } from "../../shared/run";
import { expect, fake, settings, test } from "./test";

const work = "Visitors leave their address to get the newsletter";
const notStarted = ["Spec", "Tickets", "Implement", "PR"].map((name) => ({ name, agents: [] }));

// The Run tab is open before the run starts, and a phone opens it later: both show the same.
test("the Run tab gets the whole run at first and after every change", async ({ paseo, workspaceId }) => {
  const early = paseo.plugin.watch(runSubscription, { workspaceId });
  expect(early.events).toEqual([{ run: null }]);

  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
  const { id } = await paseo.waitForAgent("Refine");
  const refine = { name: "Refine", agents: [{ id, startedWith: work, error: null }] };
  expect(early.events.at(-1)).toEqual({ run: { work, stages: [refine, ...notStarted] } });

  const late = paseo.plugin.watch(runSubscription, { workspaceId });
  expect(late.events).toEqual([early.events.at(-1)]);
});

test("a workspace hears nothing of another one's run", async ({ paseo, workspaceId }) => {
  const other = paseo.plugin.watch(runSubscription, { workspaceId: "wks_2" });
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
  await paseo.waitForAgent("Refine");
  expect(other.events).toEqual([{ run: null }]);
});

// Paseo asks for an agent's tools while it creates it, and can fail at any point of that.
test("the Run tab says why Refine could not be started", async ({ paseo, workspaceId }) => {
  paseo.cannotStart = "spawn fake-agent ENOENT";
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
  await expect
    .poll(() => events.at(-1)?.run?.stages[0]?.agents)
    .toEqual([{ id: expect.any(String), startedWith: work, error: "spawn fake-agent ENOENT" }]);
});

// Nothing is started or stored then, so the human can start again.
test("a start that isn't possible says why, and leaves the workspace without a run", async ({ paseo, workspaceId }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const start = () => paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });

  paseo.settings = settings({});
  await expect(start()).rejects.toThrow("The Default row is not set");
  paseo.settings = { rows: { default: "fake" } };
  await expect(start()).rejects.toThrow("The settings of the plugin cannot be read");
  expect(events).toEqual([{ run: null }]);
  expect(paseo.agents).toEqual([]);

  paseo.settings = settings({ default: fake });
  await start();
  await paseo.waitForAgent("Refine");
});

// Two devices can send the command at the same moment.
test("a workspace gets one run only", async ({ paseo, workspaceId }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const start = (text: string) => paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work: text });
  const [first, second] = await Promise.allSettled([start(work), start("Something else")]);
  expect(first.status).toBe("fulfilled");
  expect(second).toMatchObject({ reason: { message: expect.stringContaining("already has a run") } });

  await paseo.waitForAgent("Refine");
  expect(paseo.agents).toHaveLength(1);
  expect(events.at(-1)?.run?.work).toBe(work);
});
