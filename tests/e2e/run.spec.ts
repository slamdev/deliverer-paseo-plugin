import { cli, expect, test, writeScript } from "./test";

// The human types the command in a new agent's message box and ends up in the chat of the agent that the plugin started.
test("/deliver simple leads to Refine's chat in the Run tab", async ({ page, workspace }) => {
  writeScript(workspace, [
    { prompt: "Until when can they cancel?", steps: [{ say: "Until the day before" }] },
    {
      prompt: "Visitors book a table",
      steps: [{ tool: "deliverer_skill", input: { name: "grill-with-docs" } }, { say: "What time do you open?" }],
    },
  ]);

  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Visitors book a table");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Refine started with")).toBeVisible();
  const outline = page.getByRole("list", { name: "Run outline" });
  await expect(outline.getByRole("listitem")).toContainText(["Refine", "Spec", "Tickets", "Implement", "PR"]);
  await expect(page.getByText(/Call the Skill tool twice, for "grilling" and "domain-modeling"/)).toBeVisible();
  await expect(page.getByText(/What time do you open\?/)).toBeVisible();
  await expect(page.getByText("You are one stage of an automatic run.")).toHaveCount(0);
  await page.getByRole("button", { name: "Show the full prompt" }).click();
  await expect(page.getByText("You are one stage of an automatic run.")).toBeVisible();

  await page.getByRole("textbox", { name: "Message agent..." }).fill("Until when can they cancel?");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Until the day before")).toBeVisible();

  const listed = async (...options: string[]) => {
    const agents = await cli<{ name: string; workspaceId: string }[]>("ls", "--global", ...options);
    return agents.filter(({ workspaceId }) => workspaceId === workspace.id).map(({ name }) => name);
  };
  expect(await listed()).toEqual([]);
  expect(await listed("--background")).toEqual(["Refine"]);
});
