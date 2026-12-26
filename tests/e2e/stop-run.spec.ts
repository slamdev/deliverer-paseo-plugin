import type { Script } from "../../dev/fake-script";
import { existsSync } from "node:fs";
import path from "node:path";
import { cli, expect, goOn, test, writeScript } from "./test";

const forge = "https://github.com/slamdev/booking/issues";
const report = (input: object) => ({ tool: "deliverer_report", input: { ...input } });

// Where the test finds it, whichever worktree the agent works in.
const leave = (file: string) => ({ shell: `touch "$(git rev-parse --git-common-dir)/${file}"` });

const script: Script = [
  // Paseo wakes Implement with this once its child agent was stopped.
  { prompt: 'source-agent-title="Booking form"', steps: [{ wait: "go on" }, leave("woken")] },
  { prompt: "How far is the form?", steps: [{ say: "Half of it is there" }] },
  { prompt: "Who builds the form?", steps: [{ say: "My implementer does" }] },
  { prompt: "Build the form", steps: [{ say: "I begin" }, { wait: "go on" }, leave("built")] },
  {
    prompt: `The spec is ${forge}/2. Its tickets are:`,
    steps: [
      {
        tool: "create_workspace",
        input: { isolation: "worktree", baseBranch: "refs/heads/work", background: true },
        save: "child",
      },
      {
        tool: "create_agent",
        input: {
          title: "Booking form",
          provider: "fake/small",
          settings: { modeId: "auto" },
          workspaceId: "{{child.workspaceId}}",
          initialPrompt: "Build the form",
        },
      },
      { say: "I wait for the form" },
    ],
  },
  {
    prompt: `The spec is ${forge}/2. Read it`,
    steps: [report({ tickets: [{ reference: `${forge}/3`, title: "Form" }] })],
  },
  { prompt: `## Your input\n\n${forge}/1`, steps: [report({ spec: `${forge}/2` })] },
  {
    prompt: "Take bookings for tables",
    steps: [{ shell: "git commit --quiet --allow-empty --message Start" }, report({ briefing: `${forge}/1` })],
  },
];

test("Stop run stops a stage and its child agent, which then only answer the human", async ({
  page,
  runTab,
  workspace,
}) => {
  writeScript(workspace, script);
  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Take bookings for tables");
  await page.keyboard.press("Enter");

  const outline = runTab.getByRole("list", { name: "Run outline" });
  const implement = outline.getByRole("button", { name: /^Implement,/ });
  const child = outline.getByRole("button", { name: /^Booking form,/ });
  await expect(child).toHaveAccessibleName("Booking form, running", { timeout: 20_000 });
  await expect(runTab.getByText("I wait for the form")).toBeVisible();

  await runTab.getByRole("button", { name: "Run controls" }).click();
  await runTab.getByRole("menuitem", { name: "Stop run" }).click();
  await expect(runTab.getByRole("status")).toContainText("This run is stopped.");
  await expect(implement).toHaveAccessibleName("Implement, stopped");
  await expect(child).toHaveAccessibleName("Booking form, stopped");
  await expect(page.getByRole("button", { name: workspace.title, exact: true })).toContainText("Implement stopped");

  // Paseo wakes the parent of an agent that was stopped about two seconds later, and tells it so.
  const agents = await cli<{ id: string; name: string; workspaceId: string }[]>("ls", "--global", "--background");
  const { id = "" } = agents.find((agent) => agent.workspaceId === workspace.id && agent.name === "Implement") ?? {};
  const wokenBy = async () => {
    const { items } = await cli<{ items: { name?: string }[] }>("logs", id);
    return items.map(({ name }) => name);
  };
  await expect.poll(wokenBy, { timeout: 15_000 }).toContain("agent_errored");
  goOn(workspace, "go on");

  const messageBox = runTab.getByRole("textbox", { name: "Message agent..." });
  await messageBox.fill("Who builds the form?");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("My implementer does")).toBeVisible();
  await child.click();
  await messageBox.fill("How far is the form?");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("Half of it is there")).toBeVisible();

  await expect(implement).toHaveAccessibleName("Implement, stopped");
  await expect(child).toHaveAccessibleName("Booking form, stopped");
  await expect(runTab.getByRole("status")).toContainText("This run is stopped.");
  for (const file of ["woken", "built"]) expect(existsSync(path.join(workspace.path, ".git", file))).toBe(false);
});
