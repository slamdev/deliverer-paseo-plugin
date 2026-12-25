import { expect, runFakeAgent, test } from "./test";

const label = ["--label", "deliver/ping=true"];

// An agent's ping reaches the human: a labelled agent calls the tool, and the panel, opened from the Command Center,
// shows its message, its agent and its time.
test("a labelled agent's ping shows up in the panel", async ({ page, workspace }) => {
  const before = Date.now();
  await runFakeAgent(workspace, 'deliver_ping {"message": "Login works"}', "--title", "Fix the login", ...label);
  const after = Date.now();

  await page.keyboard.press("Control+K");
  await page.keyboard.type("Open Deliver");
  await page.getByRole("button", { name: "Open Deliver" }).click();

  await expect(page.getByText("Login works", { exact: true })).toBeVisible();
  const detail = await page.getByText("Fix the login · ").textContent();
  const sentAt = Date.parse(detail?.split(" · ")[1] ?? "");
  // The panel shows whole seconds.
  expect(sentAt).toBeGreaterThan(before - 1000);
  expect(sentAt).toBeLessThanOrEqual(after);
});

// Everyday agents do not carry the tool: of two agents that differ in the label only, one is offered it.
test("only a labelled agent is offered the tool", async ({ workspace }) => {
  const offered = async (...options: string[]) => (await runFakeAgent(workspace, "tools", ...options)).split("\n");
  const everyday = await offered();
  const labelled = await offered(...label);

  expect(labelled.filter((tool) => !everyday.includes(tool))).toEqual(["deliver_ping"]);
});
