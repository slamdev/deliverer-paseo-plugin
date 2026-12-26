import type { Page } from "@playwright/test";
import { expect, goOn, testWithOwnPaseo, writeScript } from "./test";

// Paseo shows a notification only on the device that was used last, and drops those that come too close together. In
// the shared Paseo, both would depend on the other tests.
const test = testWithOwnPaseo("follow-runs");

// Puts a stand-in in the place of the browser's own notifications, which a headless one doesn't show and a test can't
// press. Returns what was shown so far, and how to press the last one.
async function catchNotifications(page: Page) {
  const shown = await page.evaluateHandle(() => {
    const all: { text: string; press: () => void }[] = [];
    class Shown extends EventTarget {
      static readonly permission = "granted";

      constructor(title: string, { body }: { body: string }) {
        super();
        all.push({ text: `${title}: ${body}`, press: () => this.dispatchEvent(new Event("click")) });
      }
    }
    Object.assign(globalThis, { Notification: Shown });
    return all;
  });
  return {
    texts: () => shown.evaluate((all) => all.map(({ text }) => text)),
    press: () => shown.evaluate((all) => all.at(-1)?.press()),
  };
}

// The human leaves a run alone until it calls them, and finds the way back.
test("the badge, a notification and the header button lead to a run", async ({ page, runTab, workspace }) => {
  const question = { title: "The largest party", body: "The biggest table has ten seats.", recommended: "Ten" };
  writeScript(workspace, [
    {
      prompt: "Visitors book a table",
      steps: [{ wait: "ask" }, { tool: "deliverer_ask", input: { questions: [question] } }],
    },
  ]);
  const notifications = await catchNotifications(page);
  const row = page.getByRole("button", { name: workspace.title, exact: true });
  const headerButton = page.getByRole("button", { name: "Open the run", exact: true });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("Refine");
  await expect(headerButton).toHaveCount(0);

  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Visitors book a table");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("Refine started with")).toBeVisible();
  await expect(row.getByText("Refine", { exact: true })).toBeVisible();
  await expect(headerButton).toBeVisible();

  await page.getByRole("button", { name: "New workspace", exact: true }).first().click();
  await expect(runTab).toBeHidden();
  expect(await notifications.texts()).toEqual([]);
  goOn(workspace, "ask");
  await expect(row.getByText("Refine · 1 question", { exact: true })).toBeVisible();
  await expect.poll(notifications.texts).toEqual(["Refine · 1 question: Visitors book a table"]);
  await notifications.press();
  await expect(runTab.getByText("The biggest table has ten seats.")).toBeVisible();

  await page.keyboard.press("Control+Shift+A");
  await expect(runTab).toBeHidden();
  await headerButton.click();
  await expect(runTab.getByText("The biggest table has ten seats.")).toBeVisible();
  // Nor did anything else call the human meanwhile.
  expect(await notifications.texts()).toHaveLength(1);
});
