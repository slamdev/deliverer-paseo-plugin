import { expect, testWithOwnPaseo } from "./test";

// While a reviewer is on, every run has Review, so the other tests must not share these settings.
const test = testWithOwnPaseo("custom-reviewer");

// The text goes from the agent texts in the plugin's server part through Paseo to the settings screen.
test("a custom reviewer that is on shows what the plugin adds to its prompt", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  await page.getByRole("button", { name: "deliverer", exact: true }).click();
  await page.getByRole("button", { name: "Add a custom reviewer" }).click();
  await page.getByRole("switch", { name: "New reviewer" }).click();
  await expect(page.getByText("The plugin adds this to the prompt")).toBeVisible();
  await expect(page.getByText("`git diff origin/<target>...<branch>`")).toBeVisible();
});
