import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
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

// With a new worktree of the workspace's project, and a model of the fake agent.
async function openNewWorkspaceScreen(page: Page, workspace: { path: string }): Promise<void> {
  // A worktree needs a commit to start from.
  execFileSync("git", ["-C", workspace.path, "commit", "--quiet", "--allow-empty", "--message", "Start"]);
  await page.getByRole("button", { name: "New workspace", exact: true }).first().click();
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
}

// If the plugin did not see the file, a run would start without it.
test("/deliver with a file on the New workspace screen creates nothing and keeps text and file", async ({
  page,
  workspace,
}) => {
  await openNewWorkspaceScreen(page, workspace);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add attachment" }).click();
  await page.getByText("Upload file", { exact: true }).click();
  await (await chooser).setFiles({ name: "menu.txt", mimeType: "text/plain", buffer: Buffer.from("Soup") });
  const box = page.getByRole("textbox").last();
  await box.fill("/deliver Visitors book a table");
  await page.getByRole("button", { name: "Create", exact: true }).click();

  await expect(page.getByText("/deliver takes no files. Remove them, send again, and attach them")).toBeVisible();
  await expect(box).toHaveText("/deliver Visitors book a table");
  await expect(page.getByText("menu.txt", { exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/new");

  const workspaces = await cli<{ workspaceId: string; project: string }[]>("workspace", "ls");
  const inProject = workspaces.filter(({ project }) => project === workspace.title);
  expect(inProject.map(({ workspaceId }) => workspaceId)).toEqual([workspace.id]);
  for (const option of ["--all", "--background"]) {
    const agents = await cli<{ workspaceId: string }[]>("ls", "--global", option);
    expect(agents.filter(({ workspaceId }) => workspaceId === workspace.id)).toEqual([]);
  }
});
