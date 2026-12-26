import { execFileSync } from "node:child_process";
import { expect, test, writeScript } from "./test";

// The branch is the one reason that belongs to the test's own workspace and leaves the other tests alone.
test("a start that was refused on the default branch works on another one", async ({ page, workspace }) => {
  writeScript(workspace, [{ prompt: "Visitors book a table", steps: [{ say: "What time do you open?" }] }]);
  const newBranch = (name: string) =>
    execFileSync("git", ["-C", workspace.path, "checkout", "-b", name], { stdio: "ignore" });
  newBranch("main");

  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Visitors book a table");
  await page.keyboard.press("Enter");
  await expect(page.getByText("The run did not start")).toBeVisible();
  await expect(page.getByText("This workspace is on the default branch")).toBeVisible();
  await expect(page.getByText("Visitors book a table", { exact: true })).toBeVisible();

  newBranch("booking");
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(page.getByText("What time do you open?")).toBeVisible();
  await expect(page.getByText("The run did not start")).toHaveCount(0);
});
