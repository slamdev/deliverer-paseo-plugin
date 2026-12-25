import { expect, test } from "./test";

// The panel opens from the Command Center and shows the answer of the plugin's server part, which has no pings.
test("the panel shows the server's empty answer", async ({ page }) => {
  await page.keyboard.press("Control+K");
  await page.keyboard.type("Open Deliver");
  await page.getByRole("button", { name: "Open Deliver" }).click();

  await expect(page.getByText("No pings yet")).toBeVisible();
});
