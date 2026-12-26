// PROTOTYPE, throwaway. Opens a workspace, runs steps, takes a picture after each:
// node dev/prototype-look.ts <url> <out prefix> <wide|phone> <workspace id> [press:<text> | type:<text> | wait:<seconds> | for:<text>] …
import { chromium } from "@playwright/test";
const [url = "", out = "", size = "wide", workspace = "", ...steps] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
const context = await browser.newContext({
  viewport: size === "wide" ? { width: 1440, height: 900 } : { width: 390, height: 844 },
  colorScheme: size === "wide" ? "light" : "dark",
});
context.setDefaultTimeout(4000);
const page = await context.newPage();
await page.goto(url);
await page.getByRole("button", { name: "Allow", exact: true }).click();
await page.waitForURL(/srv_/);
await page.goto(`${url}/h/${/srv_\w+/.exec(page.url())?.[0]}/workspace/${workspace}`);
await page.waitForTimeout(1500);
let i = 0;
await page.screenshot({ path: `${out}-0.png` });
for (const step of steps) {
  const [, kind, value = ""] = /^(\w+):([\s\S]*)$/.exec(step) ?? [];
  try {
    if (kind === "press")
      await page
        .getByRole("button", { name: new RegExp(value) })
        .first()
        .click();
    if (kind === "wait") await page.waitForTimeout(Number(value) * 1000);
    if (kind === "for") await page.getByText(value).first().waitFor({ timeout: 100_000 });
    if (kind === "type") {
      await page.getByRole("textbox").last().fill(value);
      await page.waitForTimeout(300);
      await page.keyboard.press("Enter");
    }
  } catch (error) {
    console.log(step, String(error).slice(0, 300));
    break;
  }
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}-${++i}.png` });
}
await browser.close();
