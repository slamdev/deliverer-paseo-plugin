import path from "node:path";
import { deliver } from "./play-run";
import { cliOf, expect, REMINDER, testWithOwnPaseo, writeScript } from "./test";

const test = testWithOwnPaseo("other-plugins");

test("an agent that another plugin brought back is reminded when it stops without a report", async ({
  page,
  runTab,
  workspace,
  instance,
}) => {
  await cliOf(instance, "plugin", "install", path.join(import.meta.dirname, "second-plugin"));
  writeScript(workspace, [
    { prompt: REMINDER, steps: [{ say: "I need your opening hours" }] },
    { prompt: "Continue after the limit", steps: [{ say: "I go on with the tables" }] },
    { prompt: "Visitors book a table", steps: [{ fail: "You've hit your limit" }] },
  ]);
  await deliver(page, "Visitors book a table");

  await expect(runTab.getByText("I go on with the tables")).toBeVisible();
  await expect(runTab.getByText("I need your opening hours")).toBeVisible();
});
