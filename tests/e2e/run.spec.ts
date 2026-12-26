import { cli, expect, goOn, REMINDER, runFakeAgent, test, writeScript } from "./test";

// The human types the command in a new agent's message box and ends up in the chat of the agent that the plugin started.
test("/deliver simple leads to Refine's chat in the Run tab", async ({ page, runTab, workspace }) => {
  writeScript(workspace, [
    { prompt: REMINDER, steps: [{ say: "I need your opening hours" }] },
    { prompt: "Until when can they cancel?", steps: [{ say: "Until the day before" }] },
    {
      prompt: "Visitors book a table",
      steps: [{ tool: "deliverer_skill", input: { name: "grill-with-docs" } }, { say: "What time do you open?" }],
    },
  ]);

  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Visitors book a table");
  await page.keyboard.press("Enter");

  await expect(runTab.getByText("Refine started with")).toBeVisible();
  const outline = runTab.getByRole("list", { name: "Run outline" });
  await expect(outline.getByRole("listitem")).toContainText(["Refine", "Spec", "Tickets", "Implement", "PR"]);
  await expect(runTab.getByText(/Call the Skill tool twice, for "grilling" and "domain-modeling"/)).toBeVisible();
  await expect(runTab.getByText(/What time do you open\?/)).toBeVisible();
  await expect(runTab.getByText("You are one stage of an automatic run.")).toHaveCount(0);
  await runTab.getByRole("button", { name: "Show the full prompt" }).click();
  await expect(runTab.getByText("You are one stage of an automatic run.")).toBeVisible();

  await expect(runTab.getByText("I need your opening hours")).toBeVisible();
  await expect(outline.getByRole("listitem").first()).toHaveText(/^Refine.*waits for you$/);
  await runTab.getByRole("textbox", { name: "Message agent..." }).fill("Until when can they cancel?");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("Until the day before")).toBeVisible();

  const listed = async (...options: string[]) => {
    const agents = await cli<{ name: string; workspaceId: string }[]>("ls", "--global", ...options);
    return agents.filter(({ workspaceId }) => workspaceId === workspace.id).map(({ name }) => name);
  };
  expect(await listed()).toEqual([]);
  expect(await listed("--background")).toEqual(["Refine"]);
});

// Each stage is an agent of its own, and the tab moves on to it by itself.
test("Refine's report leads to Spec's chat", async ({ page, runTab, workspace }) => {
  const briefing = ".scratch/booking/briefing.md";
  writeScript(workspace, [
    { prompt: REMINDER, steps: [{ say: "Nothing to add" }] },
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
  await expect(runTab.getByText(/Accepted\. The run moves on without you\./)).toBeVisible();
  const outline = runTab.getByRole("list", { name: "Run outline" });
  const spec = outline.getByRole("listitem").nth(1);
  await expect(spec).toHaveText("Specnot started");

  goOn(workspace, "end the turn");
  await expect(runTab.getByText("Spec started with")).toBeVisible();
  await expect(runTab.getByText(briefing, { exact: true })).toBeVisible();
  await expect(runTab.getByText("I will test it at the booking form")).toBeVisible();
  await expect(spec).toHaveText(/^Spec[0-9a-f]{7} · \d{4}-\d{2}-\d{2}waits for you$/);
  await expect(outline.getByRole("listitem").first()).toHaveText(/^Refine.*finished$/);
});

// Paseo itself shows neither for the hidden agents of a run.
test("the Run tab shows a permission prompt and a failed turn, and the human gets the agent going again", async ({
  page,
  runTab,
  workspace,
}) => {
  const limit = "You've hit your limit · resets 3pm";
  writeScript(workspace, [
    { prompt: "The limit is gone", steps: [{ say: "Going on" }, { wait: "end" }] },
    { prompt: "Visitors book a table", steps: [{ permission: "Read the menu" }, { fail: limit }] },
  ]);
  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Visitors book a table");
  await page.keyboard.press("Enter");

  const refine = runTab.getByRole("list", { name: "Run outline" }).getByRole("listitem").first();
  await expect(refine).toHaveText(/^Refine.*waits for you$/);
  await runTab.getByRole("button", { name: "Allow" }).click();
  await expect(refine).toHaveText(/^Refine.*failed$/);
  await expect(runTab.getByRole("alert").getByText(limit)).toBeVisible();

  await runTab.getByRole("textbox", { name: "Message agent..." }).fill("The limit is gone");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("Going on")).toBeVisible();
  await expect(refine).toHaveText(/^Refine.*running$/);
  await expect(runTab.getByRole("alert")).toHaveCount(0);
});

test("the Command Center opens the Run tab", async ({ page, runTab }) => {
  await page.keyboard.press("Control+K");
  await page.keyboard.type("Open Deliverer");
  await page.getByRole("button", { name: "Open Deliverer", exact: true }).click();
  await expect(runTab.getByText("No run here yet")).toBeVisible();
});

// Everyday agents do not carry the plugin's tools.
test("an agent outside a run is offered none of the plugin's tools", async ({ workspace }) => {
  const offered = (await runFakeAgent(workspace, "tools")).split("\n");
  expect(offered).toContain("create_agent");
  expect(offered.filter((tool) => tool.startsWith("deliverer_"))).toEqual([]);
});
