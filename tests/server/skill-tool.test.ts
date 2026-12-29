import { startRunRpc } from "../../shared/run";
import { expect, test } from "./test";
import type { Paseo } from "./stand-in/paseo";

const SKILLS = [
  "wayfinder",
  "to-spec",
  "to-tickets",
  "implement-spec",
  "implement",
  "pr",
  "grilling",
  "domain-modeling",
  "prototype",
  "research",
  "tdd",
  "codebase-design",
  "code-review",
];

async function startRefine(paseo: Paseo, workspaceId: string) {
  await paseo.plugin.call(startRunRpc, { workspaceId, work: "Send a newsletter" });
  return paseo.waitForAgent("Refine");
}

test("an agent of a run gets each of the 13 skills by its name", async ({ paseo, workspaceId }) => {
  const refine = await startRefine(paseo, workspaceId);
  for (const name of SKILLS) {
    const { text, isError } = await refine.callTool("deliverer_skill", { name });
    expect(isError, name).toBeFalsy();
    // The frontmatter is meant for the tool that loads a skill.
    expect(text, name).not.toMatch(/^(---|name:)/);
    expect(text?.length, name).toBeGreaterThan(50);
  }
  const { text } = await refine.callTool("deliverer_skill", { name: "grilling" });
  expect(text).toMatch(/^Interview the user relentlessly/);
});

// The skills link to their files with and without a leading "./" and with an anchor.
test("an agent gets the files that a skill links to", async ({ paseo, workspaceId }) => {
  const refine = await startRefine(paseo, workspaceId);
  for (const file of ["mocking.md", "./mocking.md", "mocking.md#when-to-mock"]) {
    expect(await refine.callTool("deliverer_skill", { name: "tdd", file })).toEqual({
      text: expect.stringContaining("# When to Mock"),
    });
  }
});

// Links are stored under the names of the files.
test("an agent can pass the path of a file as an escaped link has it", async ({ paseo, workspaceId }) => {
  const refine = await startRefine(paseo, workspaceId);
  expect(await refine.callTool("deliverer_skill", { name: "tdd", file: "mocking%2Emd" })).toEqual({
    text: expect.stringContaining("# When to Mock"),
  });
});

test("the skill tool is described word for word", async ({ paseo, workspaceId }) => {
  const refine = await startRefine(paseo, workspaceId);
  expect(refine.describe("deliverer_skill")).toBe(
    "Get the text of a skill, and follow it. Use this wherever a skill or your task says to call the Skill tool with a name. For a file that the skill links to, pass its path from the link as `file`.",
  );
});

test("a skill or file that the plugin lacks", async ({ paseo, workspaceId }) => {
  const refine = await startRefine(paseo, workspaceId);
  expect(await refine.callTool("deliverer_skill", { name: "frontend-design" })).toEqual({
    isError: true,
    text: 'The plugin does not have a skill "frontend-design". If your own Skill tool has it, use that.',
  });
  // A name that every JavaScript object knows.
  expect((await refine.callTool("deliverer_skill", { name: "constructor" })).isError).toBe(true);
  expect(await refine.callTool("deliverer_skill", { name: "tdd", file: "deep-modules.md" })).toEqual({
    isError: true,
    text: 'The skill "tdd" has no file "deep-modules.md". It has: tests.md, mocking.md.',
  });
});

// Paseo asks again after a reload, and the agent would lose the tool in the middle of its work.
test("only agents of a run are offered the plugin's tools, also after a reload", async ({ paseo, workspaceId }) => {
  const refine = await startRefine(paseo, workspaceId);
  const everyday = await paseo.api.workspaces.ref(workspaceId).agents.create({
    title: "Everyday",
    prompt: "Fix the login",
    config: { provider: "fake/large" },
  });
  const tools = (id: string) => paseo.agents.find((agent) => agent.id === id)?.tools;
  expect(tools(refine.id)).toEqual(["deliverer_skill", "deliverer_ask", "deliverer_report"]);
  expect(tools(everyday.id)).toEqual([]);

  await paseo.reloadPlugin();
  expect(tools(refine.id)).toEqual(["deliverer_skill", "deliverer_ask", "deliverer_report"]);
  expect(tools(everyday.id)).toEqual([]);
});
