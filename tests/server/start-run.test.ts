import { startRunRpc } from "../../shared/run";
import type { Paseo } from "./stand-in/paseo";
import { expect, fake, git, settings, suffixOf, test } from "./test";

const work = "Visitors leave their address to get the newsletter";

// Paseo would open a tab for an agent it doesn't hide, and tie one with a parent to that.
test("a run starts Refine as a fresh, hidden agent of its own", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });

  const refine = await paseo.waitForAgent("Refine");
  expect(refine.workspaceId).toBe(workspaceId);
  expect(refine.created).toMatchObject({
    background: true,
    labels: { "deliverer/run": workspaceId, "deliverer/stage": "refine" },
  });
  expect(refine.created.parent).toBeUndefined();
  expect(paseo.agents).toEqual([refine]);
});

test("Refine starts with the typed work, as in its stored prompt", async ({ paseo, workspaceId }) => {
  paseo.settings = settings({ default: { provider: "fake", model: "small", thinking: "high", mode: "auto" } });
  await paseo.plugin.call(startRunRpc, { workspaceId, work });

  await expect(suffixOf(await paseo.waitForAgent("Refine"))).toMatchFileSnapshot("prompts/refine.txt");
});

// `$&` and its like mean something where text is replaced in a string, and braces and `<` in a template.
test("the typed work reaches the prompt as it was typed", async ({ paseo, workspaceId }) => {
  const odd = "Costs $& or $1\n\n- `code` and ${more}\n\\n {work} {{work}} {{…}} <b>\n{{> run}}\nis bold";
  await paseo.plugin.call(startRunRpc, { workspaceId, work: odd });
  expect((await paseo.waitForAgent("Refine")).created.prompt).toContain(`\n\n${odd}\n\n## The user\n`);
});

// Refine's own row wins over the Default row.
test("Refine runs with the settings of its row", async ({ paseo, workspaceId }) => {
  paseo.settings = settings({
    default: fake,
    refine: { provider: "claude", model: "claude-opus-5-6", thinking: "medium", mode: "auto" },
  });
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  expect((await paseo.waitForAgent("Refine")).created.config).toEqual({
    provider: "claude/claude-opus-5-6",
    thinkingOptionId: "medium",
    modeId: "auto",
  });
});

// The provider lists neither models nor modes. Its child agents get the same settings, which the prompt names.
test("Refine leaves to the provider what the row leaves to it", async ({ paseo, workspaceId }) => {
  paseo.settings = settings({ default: { provider: "plain", model: null, thinking: null, mode: null } });
  await paseo.plugin.call(startRunRpc, { workspaceId, work });

  const refine = await paseo.waitForAgent("Refine");
  expect(refine.model).toBeUndefined();
  expect(refine.created.config).not.toHaveProperty("modeId");
  expect(refine.created.config).not.toHaveProperty("thinkingOptionId");
  expect(refine.created.prompt).toContain("provider `plain/default` and settings `{}`");
});

// The providers can take half a minute just after a start of Paseo.
test("of two starts in one folder at the same time, the second is refused", async ({ paseo, workspaceId }) => {
  let answer = () => {};
  paseo.providersTake = new Promise((resolve) => (answer = resolve));
  paseo.workspaces.push({ id: "wks_2", directory: paseo.workspace(workspaceId).directory });
  const starts = [workspaceId, "wks_2"].map((id) => paseo.plugin.call(startRunRpc, { workspaceId: id, work }));
  answer();
  const reasons = (await Promise.all(starts)).flatMap((start) => start.reasons);
  expect(reasons).toMatchObject([{ title: expect.stringMatching(/^The run “.*” works in this folder$/) }]);
  await paseo.waitForAgent("Refine");
  expect(paseo.agents).toHaveLength(1);
});

// Starts a run, and does this to its folder once the plugin has looked at the branch.
async function startDuringCheck(paseo: Paseo, workspaceId: string, change: (folder: string) => void) {
  let answer = () => {};
  paseo.providersTake = new Promise((resolve) => (answer = resolve));
  const start = paseo.plugin.call(startRunRpc, { workspaceId, work });
  // Long enough for the look at the branch.
  await new Promise((resolve) => setTimeout(resolve, 300));
  change(paseo.workspace(workspaceId).directory);
  answer();
  return (await start).reasons;
}

const changedTo = (branch: string) => ({
  title: "The branch has changed during the check",
  detail: `It was “newsletter”, and is “${branch}” now. Start the run again if that is right.`,
  inSettings: false,
});

test("a start is refused when another branch is checked out during the check", async ({ paseo, workspaceId }) => {
  const reasons = await startDuringCheck(paseo, workspaceId, (folder) =>
    git(folder, "switch", "--quiet", "--create", "main"),
  );
  expect(reasons).toEqual([changedTo("main")]);
  expect(paseo.agents).toEqual([]);
});

// Paseo gives the branch of a new worktree its name in the background.
test("a run goes on with the new name of a branch that is renamed during the check", async ({ paseo, workspaceId }) => {
  const reasons = await startDuringCheck(paseo, workspaceId, (folder) =>
    git(folder, "branch", "--move", "send-newsletter"),
  );
  expect(reasons).toEqual([]);
  const refine = await paseo.waitForAgent("Refine");
  expect(paseo.agents).toEqual([refine]);
  // A report from another branch is told the run's own one.
  git(paseo.workspace(workspaceId).directory, "switch", "--quiet", "--create", "experiment");
  expect(await refine.callTool("deliverer_report", { briefing: "Send it weekly" })).toMatchObject({
    isError: true,
    text: expect.stringContaining("but the run's branch is send-newsletter."),
  });
});

test("a start is refused when the branch gets the name of a default branch during the check", async ({
  paseo,
  workspaceId,
}) => {
  const reasons = await startDuringCheck(paseo, workspaceId, (folder) => git(folder, "branch", "--move", "main"));
  expect(reasons).toMatchObject([
    { title: "This workspace is on the default branch", detail: expect.stringContaining("which is “main” here.") },
  ]);
  expect(paseo.agents).toEqual([]);
});

// The name is in the history of the other branch, but the branch that was checked still has it.
test("a start is refused when a branch that once had the same name is checked out during the check", async ({
  paseo,
  workspaceId,
}) => {
  const { directory } = paseo.workspace(workspaceId);
  git(directory, "branch", "--move", "old-newsletter");
  git(directory, "switch", "--quiet", "--create", "newsletter");
  const reasons = await startDuringCheck(paseo, workspaceId, (folder) =>
    git(folder, "switch", "--quiet", "old-newsletter"),
  );
  expect(reasons).toEqual([changedTo("old-newsletter")]);
  expect(paseo.agents).toEqual([]);
});
