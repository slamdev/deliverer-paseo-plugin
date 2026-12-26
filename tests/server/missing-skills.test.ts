import { vi } from "vitest";
import { startRunRpc } from "../../shared/run";
import { expect, test } from "./test";

// The script that bundles the skills fails when one is missing, so this makes up a bundle that lacks two. Only
// the Complex route begins with `wayfinder`.
vi.mock("../../server/skills.generated.json", async (load) => {
  const { default: bundle } = await load<{ default: { skills: Record<string, unknown> } }>();
  const { tdd: _, wayfinder: __, ...skills } = bundle.skills;
  return { default: { ...bundle, skills } };
});

test("a start needs all skills, also those of the other route", async ({ paseo, workspaceId }) => {
  const { reasons } = await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work: "Book a table" });
  expect(reasons).toEqual([
    { title: "Skills are missing", detail: expect.stringMatching(/“wayfinder”.*“tdd”/), inSettings: true },
  ]);
  expect(paseo.agents).toEqual([]);
});
