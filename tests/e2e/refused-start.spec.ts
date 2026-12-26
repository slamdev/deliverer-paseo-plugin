import { execFileSync } from "node:child_process";
import { deliver } from "./play-run";
import { expect, REMINDER, test, writeScript } from "./test";

// The branch is the one reason that belongs to the test's own workspace and leaves the other tests alone.
test("a start that was refused on the default branch works on another one", async ({ page, runTab, workspace }) => {
  writeScript(workspace, [
    { prompt: REMINDER, steps: [{ say: "Nothing to add" }] },
    { prompt: "Visitors book a table", steps: [{ say: "What time do you open?" }] },
  ]);
  const newBranch = (name: string) =>
    execFileSync("git", ["-C", workspace.path, "checkout", "-b", name], { stdio: "ignore" });
  newBranch("main");

  await deliver(page, "simple Visitors book a table");
  await expect(runTab.getByText("The run did not start")).toBeVisible();
  await expect(runTab.getByText("This workspace is on the default branch")).toBeVisible();
  await expect(runTab.getByText("Visitors book a table", { exact: true })).toBeVisible();

  newBranch("booking");
  await runTab.getByRole("button", { name: "Start again" }).click();
  await expect(runTab.getByText("What time do you open?")).toBeVisible();
  await expect(runTab.getByText("The run did not start")).toHaveCount(0);
});
