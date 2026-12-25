import { expect, test } from "./test";

test("fails", async ({ page }) => {
  await expect(page.getByText("never there")).toBeVisible({ timeout: 1000 });
});

test("hangs", async ({ page }) => {
  test.setTimeout(0);
  await page.getByText("never there").waitFor({ timeout: 0 });
});
