import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Script } from "../../dev/fake-script";
import { ask, deliver, publish, report } from "./play-run";
import { expect, test, writeScript } from "./test";

const briefing = ".scratch/booking/briefing.md";

const script: Script = [
  // The fake agent takes nothing in during a turn, so what the plugin tells it then replaces the turn.
  {
    prompt: "The user has set the result of this stage by hand",
    steps: [report({ briefing }), { say: "Then I leave it" }],
  },
  { prompt: "What about your report?", steps: [{ wait: "never" }] },
  { prompt: `## Your input\n\n${briefing}`, steps: [{ say: "I read the briefing" }, { wait: "never" }] },
  { prompt: "Take bookings for tables", steps: [publish(briefing), ask("Do visitors pay a deposit?")] },
];

test("a stage's result that the human sets starts the next stage", async ({ page, runTab, workspace }) => {
  writeScript(workspace, script);
  await deliver(page, "Take bookings for tables");
  await expect(runTab.getByText("Settle this: Do visitors pay a deposit?")).toBeVisible();
  writeFileSync(path.join(workspace.path, "notes.txt"), "Ask the cook");

  await runTab.getByRole("button", { name: "Run controls" }).click();
  await runTab.getByRole("menuitem", { name: "Set result by hand" }).click();
  // Paseo shows it above the whole app.
  const form = page.getByRole("dialog");
  await expect(form.getByText("notes.txt")).toBeVisible();
  await form.getByRole("radio", { name: "Briefing" }).click();
  const field = form.getByRole("textbox", { name: "Briefing" });
  await field.fill("briefing.md");
  await form.getByRole("button", { name: "Set result" }).click();
  await expect(form.getByRole("alert")).toHaveText("briefing.md does not exist in this worktree.");
  await field.fill(briefing);
  await form.getByRole("button", { name: "Set result" }).click();
  await expect(form).toBeHidden();

  await expect(runTab.getByText("I read the briefing")).toBeVisible();
  const outline = runTab.getByRole("group", { name: "Run outline" });
  await expect(outline.getByRole("button", { name: /^Spec, running/ })).toBeVisible();
  await outline.getByRole("button", { name: "Refine, set by hand" }).click();
  await expect(runTab.getByText("Settle this: Do visitors pay a deposit?")).toBeHidden();

  await runTab.getByRole("textbox", { name: "Message agent..." }).fill("What about your report?");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("Then I leave it")).toBeVisible();
  await expect(runTab.getByText(/the user set the result of this stage by hand/)).toBeVisible();
  await expect(outline.getByRole("button", { name: /^Spec, running/ })).toBeVisible();
});
