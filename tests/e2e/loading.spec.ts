import { worktree } from "../../dev/state-folder";
import { expect, test } from "./test";

// Paseo runs both parts of the plugin and has no complaint about either.
test("Paseo loads the plugin", async ({ page }) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Plugins", exact: true }).click();

  // Everything the plugin's row says. A plugin that failed or is blocked has a badge and the error there.
  await expect(page.getByRole("button", { name: "deliverer", exact: true })).toHaveText(`Ddeliverer${worktree}`);
});
