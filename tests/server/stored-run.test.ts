import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { runSubscription, startRunRpc } from "../../shared/run";
import { expect, test } from "./test";

const work = "Visitors leave their address to get the newsletter";

// A reload is also what an update of the plugin is to a run.
test("a run is there again after a reload of the plugin", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
  await paseo.waitForAgent("Refine");
  const before = paseo.plugin.watch(runSubscription, { workspaceId }).events.at(-1);
  expect(before?.run?.work).toBe(work);

  await paseo.reloadPlugin();
  expect(paseo.plugin.watch(runSubscription, { workspaceId }).events).toEqual([before]);
  await expect(paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work })).rejects.toThrow("already has");
  expect(paseo.agents).toHaveLength(1);
});

test("a run is one file with a format number", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
  const { id } = await paseo.waitForAgent("Refine");

  const folder = path.join(paseo.dataDir, "runs");
  const files = readdirSync(folder);
  expect(files).toHaveLength(1);
  expect(JSON.parse(readFileSync(path.join(folder, files[0] ?? ""), "utf8"))).toEqual({
    format: 1,
    workspaceId,
    route: "simple",
    work,
    agents: [{ id, stage: "refine" }],
  });
});
