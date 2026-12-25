// PROTOTYPE, throwaway. Screenshots of every variant: node dev/prototype-shots.ts <url> <folder>
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const [url = "", folder = "shots"] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
for (const [size, width, height, colorScheme] of [
  ["wide", 1440, 900, "light"],
  ["phone", 390, 844, "dark"],
] as const) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.log(size, "pageerror", error.message));
  await page.goto(url);
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await page
    .getByRole("button", { name: /^Export orders as CSV/ })
    .first()
    .click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${folder}/${size}-0-workspace.png` });
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Questions prototype");
  await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
  await page.getByLabel("Variant A").waitFor();
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(1500);
  for (const variant of ["A", "B", "C"]) {
    await page.getByLabel(`Variant ${variant}`).click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${folder}/${size}-${variant}.png` });
  }
  await context.close();
}
await browser.close();
