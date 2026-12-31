import { answerRound, ask, deliver, publish, report } from "./play-run";
import { expect, test, writeScript } from "./test";

const seam = "Where it is tested";

// What the fresh agent is told follows the first text of its prompt, so its entry comes before the stage's own.
test("a failed stage is retried with the answers and a corrected reference, and the run goes on", async ({
  page,
  runTab,
  workspace,
}) => {
  writeScript(workspace, [
    {
      prompt: `The user already answered these questions, in this order. A later answer replaces an earlier one to the same question. Do not ask them again:\n\n**${seam}**\nSettle this: ${seam}\n\nAnswer: Yes`,
      steps: [
        publish("docs/spec.md"),
        report({ spec: "docs/spec.md", title: "Visitors book a table online" }),
        { say: "I carried on from there" },
      ],
    },
    { prompt: "The spec to check is docs/spec.md.", steps: [report({ spec: "docs/spec.md" })] },
    { prompt: "The spec is docs/spec.md. Read it", steps: [{ wait: "never" }] },
    { prompt: `**${seam}**\nYes`, steps: [{ fail: "You have hit your limit" }] },
    { prompt: "## Your input\n\ndocs/old.md", steps: [ask(seam)] },
    { prompt: "Take bookings", steps: [publish("docs/old.md", "docs/new.md"), report({ briefing: "docs/old.md" })] },
  ]);
  await deliver(page, "Take bookings for tables");
  const outline = runTab.getByRole("group", { name: "Run outline" });
  await answerRound(runTab, seam);
  await expect(outline.getByRole("button", { name: "Spec, failed" })).toBeVisible();
  await expect(runTab.getByRole("alert")).toContainText("You have hit your limit");

  await runTab.getByRole("button", { name: "Run controls" }).click();
  await runTab.getByRole("menuitem", { name: "Retry Spec" }).click();
  // Paseo puts a plugin's dialog beside the tab, not in it.
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox", { name: "Hand over my answers" })).toBeChecked();
  const briefing = dialog.getByRole("textbox", { name: "Briefing" });
  await expect(briefing).toHaveValue("docs/old.md");
  await briefing.fill("docs/nwe.md");
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("docs/nwe.md does not exist in this worktree.");
  await briefing.fill("docs/new.md");
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog).toHaveCount(0);

  await expect(outline.getByRole("button", { name: "Tickets, running" })).toBeVisible();
  await outline.getByRole("button", { name: "Spec, finished" }).click();
  await expect(runTab.getByText("I carried on from there")).toBeVisible();
  await expect(runTab.getByText("docs/new.md", { exact: true })).toBeVisible();
  await outline.getByRole("button", { name: "Spec, replaced" }).click();
  await expect(runTab.getByText("docs/old.md", { exact: true })).toBeVisible();
  await expect(runTab.getByRole("textbox", { name: "Message agent..." })).toBeVisible();
});
