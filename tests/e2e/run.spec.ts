import { cli, expect, goOn, runFakeAgent, test, writeScript } from "./test";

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

// Each stage is an agent of its own, and the tab moves on to it by itself.
test("Refine's report leads to Spec's chat", async ({ page, workspace }) => {
  const briefing = ".scratch/booking/briefing.md";
  writeScript(workspace, [
    { prompt: `## Your input\n\n${briefing}`, steps: [{ say: "I will test it at the booking form" }] },
    {
      prompt: "Visitors book a table",
      steps: [
        { shell: `mkdir -p .scratch/booking && echo "# Booking" > ${briefing}` },
        { shell: "git add . && git commit --quiet --message 'Add the briefing'" },
        { tool: "deliverer_report", input: { briefing }, save: "answer" },
        { wait: "end the turn" },
      ],
    },
  ]);

  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Visitors book a table");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Accepted\. The run moves on without you\./)).toBeVisible();
  const spec = page.getByRole("list", { name: "Run outline" }).getByRole("listitem").nth(1);
  await expect(spec).toHaveText("Specnot started");

  goOn(workspace, "end the turn");
  await expect(page.getByText("Spec started with")).toBeVisible();
  await expect(page.getByText(briefing, { exact: true })).toBeVisible();
  await expect(page.getByText("I will test it at the booking form")).toBeVisible();
  await expect(spec).toHaveText("Spec");
});

test("the Command Center opens the Run tab", async ({ page }) => {
  await page.keyboard.press("Control+K");
  await page.keyboard.type("Open Deliverer");
  await page.getByRole("button", { name: "Open Deliverer" }).click();
  await expect(page.getByText("No run here yet")).toBeVisible();
});

// Everyday agents do not carry the plugin's tools.
test("an agent outside a run is offered none of the plugin's tools", async ({ workspace }) => {
  const offered = (await runFakeAgent(workspace, "tools")).split("\n");
  expect(offered).toContain("create_agent");
  expect(offered.filter((tool) => tool.startsWith("deliverer_"))).toEqual([]);
});
