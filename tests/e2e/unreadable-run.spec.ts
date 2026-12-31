import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { stateFolderOf } from "../../dev/state-folder";
import { deliver } from "./play-run";
import { expect, testWithOwnPaseo, writeScript } from "./test";
import { whilePluginIsOff } from "./paseo";

// The plugin reads the files of runs only when it starts, which would disturb the other tests in the shared Paseo.
const test = testWithOwnPaseo("unreadable-run");

// As after going back to an older version of the plugin.
test("a run in a newer format leaves the human its agents' chats", async ({ page, runTab, workspace, instance }) => {
  const explore = {
    title: "Look at the menu",
    provider: "fake/large",
    settings: { modeId: "default" },
    initialPrompt: "Read the menu",
  };
  writeScript(workspace, [
    { prompt: "Read the menu", steps: [{ say: "It has ten dishes" }] },
    { prompt: "Report now", steps: [{ tool: "deliverer_report", input: { outline: "outline.md" } }] },
    {
      prompt: "Visitors book a table",
      steps: [{ tool: "create_agent", input: explore }, { say: "What time do you open?" }, { wait: "never" }],
    },
  ]);
  await deliver(page, "Visitors book a table");
  await expect(runTab.getByText("What time do you open?")).toBeVisible();
  await expect(runTab.getByRole("button", { name: "Look at the menu, finished" })).toBeVisible();

  const file = path.join(stateFolderOf(instance), "paseo/plugin-data/deliverer/runs", `${workspace.id}.json`);
  let newer = "";
  whilePluginIsOff(instance, () => {
    newer = readFileSync(file, "utf8").replace('"format": 1', '"format": 2');
    writeFileSync(file, newer);
  });

  await expect(runTab.getByText("A newer version of the plugin stored this run")).toBeVisible();
  await expect(runTab.getByRole("list", { name: "Agents of this run" }).getByRole("button")).toHaveText([
    "Refine",
    "Look at the menu",
  ]);
  const row = page.getByRole("button", { name: workspace.title, exact: true });
  await expect(row.getByText("Run failed", { exact: true })).toBeVisible();

  await runTab.getByRole("textbox", { name: "Message agent..." }).fill("Report now");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText(/Not stored: the plugin cannot read this run at the moment/)).toBeVisible();
  await runTab.getByRole("button", { name: "Look at the menu" }).click();
  await expect(runTab.getByText("It has ten dishes")).toBeVisible();
  expect(readFileSync(file, "utf8")).toBe(newer);
});
