import { execFileSync } from "node:child_process";
import { cli, expect, REMINDER, test, writeScript } from "./test";

test("the Deliver button and the work on the New workspace screen start a run in the new workspace", async ({
  page,
  runTab,
  workspace,
}) => {
  // A worktree needs a commit to start from.
  execFileSync("git", ["-C", workspace.path, "commit", "--quiet", "--allow-empty", "--message", "Start"]);
  writeScript(workspace, [
    { prompt: REMINDER, steps: [{ say: "Nothing to add" }] },
    { prompt: "Visitors book a table", steps: [{ say: "What time do you open?" }] },
  ]);

  await page.getByRole("button", { name: "New workspace", exact: true }).first().click();
  // Paseo asks for a model, although the run takes its own from the settings.
  await page
    .getByRole("button", { name: /^Select model/ })
    .first()
    .click();
  await page.getByText(/fake/i).last().click();
  await page
    .getByText(/^small$/i)
    .last()
    .click();
  await page.getByRole("button", { name: "Workspace isolation" }).click();
  await page.getByRole("option", { name: "New worktree" }).click();
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  // Goes on where the button has put the cursor.
  await expect(page.getByRole("textbox").last()).toBeFocused();
  await page.keyboard.type("Visitors book a table");
  await page.getByRole("button", { name: "Create", exact: true }).click();

  await expect(runTab.getByText("What time do you open?")).toBeVisible();
  // How Paseo names the tab of a draft chat.
  await expect(page.getByRole("button", { name: "New Agent", exact: true })).toHaveCount(0);

  const id = page.url().split("/workspace/")[1];
  expect(id).not.toBe(workspace.id);
  const listed = async (...options: string[]) => {
    const agents = await cli<{ name: string; workspaceId: string }[]>("ls", "--global", ...options);
    return agents.filter(({ workspaceId }) => workspaceId === id).map(({ name }) => name);
  };
  expect(await listed()).toEqual([]);
  expect(await listed("--background")).toEqual(["Refine"]);
});
