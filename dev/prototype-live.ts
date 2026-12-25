// PROTOTYPE, throwaway. Answers one agent's round with the recommendations: node dev/prototype-live.ts <url> <workspace> <agent title>
import { chromium } from "@playwright/test";

const [url = "", workspace = "", title = ""] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
context.setDefaultTimeout(8000);
const page = await context.newPage();
await page.goto(url);
await page.getByRole("button", { name: "Allow", exact: true }).click();
await page
  .getByRole("button", { name: new RegExp(`^${workspace}`) })
  .first()
  .click();
await page.waitForTimeout(1000);
await page.keyboard.press("Control+k");
await page.keyboard.type("Questions prototype");
await page.waitForTimeout(500);
await page.keyboard.press("Enter");
await page.getByLabel("Variant A").click();
await page
  .getByRole("tab", { name: new RegExp(title) })
  .last()
  .click();
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Take the recommendation for the rest" }).click();
await page.waitForTimeout(300);
await page.getByRole("button", { name: "Send answers" }).click();
await page.waitForTimeout(1500);
await page.screenshot({ path: `../shots1/live-${title.replaceAll(/\W+/g, "-")}.png` });
await browser.close();
