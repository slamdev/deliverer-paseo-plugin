import { expect, test } from "./test";

// The choice goes through Paseo's own list of providers and its store for plugin settings, and back.
test("the Default row is still set after a reload of the page", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  await page.getByRole("button", { name: "deliverer", exact: true }).click();
  const row = page.getByTestId("settings-row-default");

  // The settings are shared by the whole run, so a repetition finds the row set already.
  await row.getByRole("button", { name: /^Provider: / }).click();
  await page.getByRole("menuitem", { name: "Fake agent" }).click();
  await row.getByRole("button", { name: /^Model: / }).click();
  await page.getByRole("menuitem", { name: "Small" }).click();
  await expect(row.getByRole("button", { name: "Model: Small" })).toBeEnabled();

  await page.reload();
  await expect(row.getByRole("button", { name: "Provider: Fake agent" })).toBeEnabled();
  await expect(row.getByRole("button", { name: "Model: Small" })).toBeEnabled();
});
