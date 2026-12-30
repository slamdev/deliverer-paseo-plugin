import type { Script } from "../../dev/fake-script";
import { deliver, report } from "./play-run";
import { expect, test, writeScript } from "./test";

const issue = (number: number) => `https://github.com/slamdev/booking/issues/${number}`;
const pr = "https://github.com/slamdev/booking/pull/7";

// Every agent before Merge only waits until the human sets its result.
const script: Script = [
  {
    prompt: `PR handed on ${pr}, ready for review`,
    steps: [{ say: "It was merged already" }, report({ merged: true })],
  },
  {
    prompt: `The PR ${pr} is merged.`,
    steps: [{ say: "The release is there" }, report({ ending: "shipped" })],
  },
  { prompt: "", steps: [{ wait: "never" }] },
];

test("a run whose PR was merged before Merge started ends without a question", async ({ page, runTab, workspace }) => {
  writeScript(workspace, script);
  await deliver(page, "Take bookings for tables");

  const outline = runTab.getByRole("group", { name: "Run outline" });
  const form = page.getByRole("dialog");
  const setResult = async (stage: string, name: string, value: string) => {
    await expect(outline.getByRole("button", { name: `${stage}, running` })).toBeVisible();
    await runTab.getByRole("button", { name: "Run controls" }).click();
    await runTab.getByRole("menuitem", { name: "Set result by hand" }).click();
    const choice = form.getByRole("radio", { name, exact: true });
    const field = form.getByRole("textbox", { name });
    await expect(choice.or(field)).toBeVisible();
    // A stage with only one kind of result has nothing to choose.
    if (await choice.isVisible()) await choice.click();
    await field.fill(value);
    await form.getByRole("button", { name: "Set result" }).click();
    await expect(form).toBeHidden();
  };
  await setResult("Refine", "Briefing", issue(1));
  await setResult("Spec", "Spec", issue(2));
  await setResult("Trim", "Spec", issue(2));
  await setResult("Tickets", "Tickets", `${issue(3)} Visitors book a table`);
  for (const stage of ["Implement", "Settle", "PR"]) await setResult(stage, "PR", pr);

  await expect(runTab.getByText("Shipped", { exact: true })).toBeVisible();
  await expect(runTab.getByText("The release is there")).toBeVisible();
  await expect(outline.getByRole("button")).toHaveText([
    ...["Refine", "Spec", "Trim", "Tickets", "Implement", "Settle", "PR"].map(
      (stage) => new RegExp(`^${stage}set by hand`),
    ),
    /^Mergefinished/,
    /^Rolloutfinished/,
  ]);
  await expect(runTab.getByRole("link", { name: pr }).first()).toHaveAttribute("href", pr);
});
