import { expect, REMINDER, test, writeScript } from "./test";

const questions = [
  {
    title: "How late a table can be cancelled",
    body: "The kitchen buys fresh food **in the morning**.",
    options: [{ label: "The day before" }, { label: "Two hours before" }],
    recommended: "The day before",
    why: "Nothing is bought by then.",
  },
  { title: "The largest party", body: "The biggest table has ten seats.", recommended: "Ten" },
];

// The human first asks back in the chat, then answers in the sheet, and later changes an answer.
test("a question round is answered in the Run tab, and the agent goes on with the answers", async ({
  page,
  runTab,
  workspace,
}) => {
  writeScript(workspace, [
    { prompt: REMINDER, steps: [{ say: "Nothing to add" }] },
    { prompt: "Answers to round 1 (changed)", steps: [{ say: "Then the kitchen buys less" }] },
    { prompt: "Answers to round 1 (2 of 2)", steps: [{ say: "Then the kitchen is safe" }] },
    { prompt: "Is there a second table?", steps: [{ say: "Yes, in the garden" }] },
    {
      prompt: "Visitors book a table",
      steps: [{ tool: "deliverer_ask", input: { questions } }, { say: "Two questions wait for you" }],
    },
  ]);

  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Visitors book a table");
  await page.keyboard.press("Enter");

  await expect(runTab.getByText("1 of 2: How late a table can be cancelled")).toBeVisible();
  await expect(runTab.getByText("The kitchen buys fresh food in the morning.")).toBeVisible();
  await expect(runTab.getByText("Two questions wait for you")).toBeVisible();
  const refine = runTab.getByRole("list", { name: "Run outline" }).getByRole("listitem").first();
  await expect(refine).toContainText("2 questions");
  const messageBox = runTab.getByRole("textbox", { name: "Message agent..." });
  await expect(messageBox).toHaveCount(0);

  await runTab.getByRole("button", { name: "Chat", exact: true }).click();
  await messageBox.fill("Is there a second table?");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("Yes, in the garden")).toBeVisible();
  await runTab.getByRole("button", { name: "Back to the questions" }).click();

  await runTab.getByRole("radio", { name: "Two hours before" }).click();
  await runTab.getByRole("button", { name: "Next" }).click();
  await runTab.getByRole("textbox", { name: "Own words: The largest party" }).fill("Twenty, with the garden");
  await runTab.getByRole("button", { name: "Review" }).click();
  await runTab.getByRole("button", { name: "Send answers" }).click();

  await expect(runTab.getByText("Then the kitchen is safe")).toBeVisible();
  await expect(messageBox).toBeVisible();
  await expect(refine).not.toContainText("question");
  const summary = runTab.getByRole("list", { name: "Answers to round 1" }).getByRole("listitem");
  await expect(summary).toContainText(["Two hours before", "Twenty, with the garden"]);
  await expect(runTab.getByText("Answers to round 1 (2 of 2)")).toHaveCount(0);

  await runTab.getByRole("button", { name: "Change: How late a table can be cancelled" }).click();
  // Paseo puts a plugin's dialog beside the tab, not in it.
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "The day before" }).click();
  await dialog.getByRole("button", { name: "Send change" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(runTab.getByText("Then the kitchen buys less")).toBeVisible();
  const changed = ["The day before", "Twenty, with the garden"];
  await expect(summary).toContainText(changed);

  await page.reload();
  await expect(summary).toContainText(changed);
});
