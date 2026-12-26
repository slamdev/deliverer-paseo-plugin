import { readFileSync } from "node:fs";
import path from "node:path";
import { startRunRpc } from "../../shared/run";
import { expect, fake, settings, test } from "./test";

const work = "Visitors leave their address to get the newsletter";

// Paseo would open a tab for an agent it doesn't hide, and tie one with a parent to that.
test("a Simple run starts Refine as a fresh, hidden agent of its own", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });

  const refine = await paseo.waitForAgent("Refine");
  expect(refine.workspaceId).toBe(workspaceId);
  expect(refine.created).toMatchObject({
    background: true,
    labels: { "deliverer/run": workspaceId, "deliverer/stage": "refine" },
  });
  expect(refine.created.parent).toBeUndefined();
  expect(paseo.agents).toEqual([refine]);
});

// The file was made from the texts in the spec and the tried skill, not from the plugin's code.
test("Refine's first prompt is its skill and its handoff suffix, word for word", async ({ paseo, workspaceId }) => {
  paseo.settings = settings({ default: { provider: "fake", model: "small", thinking: "high", mode: "auto" } });
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });

  const { prompt } = (await paseo.waitForAgent("Refine")).created;
  expect(prompt).toBe(readFileSync(path.join(import.meta.dirname, "prompts/refine.txt"), "utf8"));
});

// `$&` and its like mean something where text is replaced in a string.
test("the typed work reaches the prompt as it was typed", async ({ paseo, workspaceId }) => {
  const odd = "Costs $& or $1\n\n- `code` and ${more}\n\\n {work}";
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work: odd });
  expect((await paseo.waitForAgent("Refine")).created.prompt).toContain(`\n\n${odd}\n\n## The user\n`);
});

// Refine's own row wins over the Default row.
test("Refine runs with the settings of its row", async ({ paseo, workspaceId }) => {
  paseo.settings = settings({
    default: fake,
    refine: { provider: "claude", model: "claude-opus-5-6", thinking: "medium", mode: "auto" },
  });
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
  expect((await paseo.waitForAgent("Refine")).created.config).toEqual({
    provider: "claude/claude-opus-5-6",
    thinkingOptionId: "medium",
    modeId: "auto",
  });
});

// The provider lists neither models nor modes. Its child agents get the same settings, which the prompt names.
test("Refine leaves to the provider what the row leaves to it", async ({ paseo, workspaceId }) => {
  paseo.settings = settings({ default: { provider: "plain", model: null, thinking: null, mode: null } });
  await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });

  const refine = await paseo.waitForAgent("Refine");
  expect(refine.model).toBeUndefined();
  expect(refine.created.config).not.toHaveProperty("modeId");
  expect(refine.created.config).not.toHaveProperty("thinkingOptionId");
  expect(refine.created.prompt).toContain("provider `plain/default` and settings `{}`");
});
