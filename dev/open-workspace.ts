import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";

// Resolves once the browser has run the plugin's client part, which nothing on the page tells.
async function clientPartRan(page: Page): Promise<{ ran: Promise<void> }> {
  const manifest = path.join(import.meta.dirname, "../paseo-plugin.json");
  const { id } = JSON.parse(readFileSync(manifest, "utf8")) as { id: string };
  const debug = await page.context().newCDPSession(page);
  const ran = new Promise<void>((resolve) => {
    debug.on("Debugger.scriptParsed", ({ url }) => {
      if (url.startsWith("paseo-plugin://") && url.includes(`/${id}/`)) resolve();
    });
  });
  await debug.send("Debugger.enable");
  return { ran: ran.then(() => debug.detach()) };
}

/** Opens a throwaway Paseo in a new browser profile, allows the plugin, and goes to a workspace. */
export async function openWorkspace(page: Page, url: string, workspace: { id: string; title: string }): Promise<void> {
  const { ran } = await clientPartRan(page);
  await page.goto(url);
  const dialog = page.getByRole("dialog").filter({ hasText: "Allow plugin in this app?" });
  await Promise.race([ran, dialog.getByRole("button", { name: "Allow", exact: true }).click()]);
  await ran;
  // A new browser profile does not follow a workspace's address, so this goes through the sidebar.
  await page.getByRole("button", { name: workspace.title, exact: true }).click();
  await page.waitForURL(`**/workspace/${workspace.id}`);
  // A mouse that rests on the sidebar opens a card, which can cover what is pressed next.
  await page.mouse.move(640, 0);
}
