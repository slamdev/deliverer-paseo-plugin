import { expect, test } from "@playwright/test";
for (const n of [1, 2, 3]) {
  test(`opens Paseo ${n}`, async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Allow plugin in this app?")).toBeVisible();
  });
}
test("fails on purpose", async ({ page }) => {
  test.skip(!process.env.FAIL_ON_PURPOSE);
  await page.goto("/");
  await expect(page.getByText("No such text")).toBeVisible({ timeout: 3000 });
});
