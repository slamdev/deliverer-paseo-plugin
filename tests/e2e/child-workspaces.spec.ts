import { execFileSync } from "node:child_process";
import type { Step } from "../../dev/fake-script";
import { deliver, report } from "./play-run";
import { expect, goOn, testWithOwnPaseo, writeScript } from "./test";

// A child agent has to be created with the settings of the Default row, which another test changes in the shared Paseo.
const test = testWithOwnPaseo("child-workspaces");

const startChild = (branch: string, name: string, title: string): Step[] => [
  {
    tool: "create_workspace",
    input: {
      isolation: "worktree",
      branchName: branch,
      title: branch,
      baseBranch: "refs/heads/work",
      background: false,
    },
    save: name,
  },
  {
    tool: "create_agent",
    input: {
      title,
      provider: "fake/large",
      settings: { modeId: "default" },
      workspaceId: `{{${name}.workspaceId}}`,
      initialPrompt: `Work on ${branch}`,
    },
  },
];

test("a child workspace leads to its run, and is cleared without losing work", async ({ page, runTab, workspace }) => {
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", workspace.path, ...args], { encoding: "utf8" })
      .trim()
      .split("\n");
  writeScript(workspace, [
    { prompt: "Work on booking-form", steps: [{ shell: "echo > form.txt; git add .; git commit --quiet -m Form" }] },
    { prompt: "Work on kitchen-list", steps: [{ shell: "echo Six orders > list.txt" }, { wait: "never" }] },
    { prompt: "Work on garden-map", steps: [{ shell: "echo Ten tables > map.txt" }, { wait: "never" }] },
    { prompt: "The run's next stage", steps: [{ wait: "never" }] },
    { prompt: "## Your input\n\nhttps://", steps: [...startChild("garden-map", "map", "Map"), { wait: "never" }] },
    {
      prompt: "Visitors book a table",
      steps: [
        { shell: "git commit --quiet --allow-empty -m Start" },
        ...startChild("booking-form", "form", "Form"),
        ...startChild("kitchen-list", "list", "List"),
        { wait: "report" },
        { shell: "git merge --quiet booking-form" },
        report({ briefing: "https://github.com/slamdev/booking/issues/1" }),
      ],
    },
  ]);
  const row = (name: string) => page.getByRole("button", { name, exact: true });
  const badge = `Part of ${workspace.title}`;
  await deliver(page, "simple Visitors book a table");
  const outline = runTab.getByRole("list", { name: "Run outline" }).getByRole("listitem");
  await expect(outline.filter({ hasText: "Form" })).toContainText("finished");
  await expect(outline.filter({ hasText: "List" })).toContainText("running");

  await expect(row("kitchen-list")).toContainText(badge);
  await row("kitchen-list").click();
  await expect(runTab).toBeHidden();
  await page.getByRole("button", { name: "Open the run", exact: true }).click();
  await expect(outline.first()).toContainText("Refine");

  await row("kitchen-list").click();
  await expect(runTab).toBeHidden();
  await deliver(page, "simple Print the list");
  await expect(runTab.getByText(`This workspace belongs to the run “${workspace.title}”`)).toBeVisible();
  await runTab.getByRole("button", { name: "Open the run" }).click();
  await expect(outline.first()).toContainText("Refine");

  goOn(workspace, "report");
  await expect(runTab.getByText("Left by child agents")).toBeVisible();
  await expect(runTab.getByText("kitchen-list", { exact: true })).toBeVisible();
  await expect(row("kitchen-list")).toHaveCount(0);
  await expect(row("booking-form")).toHaveCount(0);
  expect(git("show", "kitchen-list:list.txt")).toEqual(["Six orders"]);

  // Paseo asks in a dialog of the browser.
  await expect(row("garden-map")).toContainText(badge);
  await expect(outline.filter({ hasText: "Map" })).toContainText("running");
  const asked = page.waitForEvent("dialog");
  const archive = row(workspace.title)
    .hover()
    .then(() =>
      page
        .getByTestId(/archive/)
        .first()
        .click(),
    );
  const dialog = await asked;
  expect(dialog.message()).toContain(
    "1 child agent of this run is still working in a workspace of its own and will be stopped.",
  );
  await dialog.accept();
  await archive;
  await expect(row("garden-map")).toHaveCount(0);
  await expect
    .poll(() => git("for-each-ref", "--format=%(refname:short)", "refs/heads"))
    .toEqual(["garden-map", "kitchen-list", "work"]);
  await expect.poll(() => git("worktree", "list")).toHaveLength(1);
  expect(git("show", "garden-map:map.txt")).toEqual(["Ten tables"]);
});
