// PROTOTYPE, throwaway. Answers in every variant and checks what stays: node dev/prototype-try.ts <url> <folder>
import { chromium } from "@playwright/test";

const [url = "", folder = "shots"] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
const open = async (width: number, height: number) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  await page.goto(url);
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await page
    .getByRole("button", { name: /^Export orders as CSV/ })
    .first()
    .click();
  await page.waitForTimeout(1000);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Questions prototype");
  await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
  await page.getByLabel("Variant A").waitFor();
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(800);
  return page;
};
const wide = await open(1440, 900);
await wide.getByLabel("Variant C").click();
await wide.getByRole("button", { name: "Agree" }).first().click();
await wide.waitForTimeout(1200);
// The draft reaches a second device.
const phone = await open(390, 844);
await phone.getByLabel("Variant B").click();
await phone.getByLabel("Question 2: How long a file is kept").click();
await phone.getByRole("radio", { name: /30 days/ }).click();
await phone.waitForTimeout(1200);
await phone.screenshot({ path: `${folder}/try-1-phone-draft.png` });
await phone.getByLabel(/Question 5/).click();
await phone.getByRole("button", { name: "Review" }).click();
await phone.screenshot({ path: `${folder}/try-2-phone-review.png` });
await phone.getByRole("button", { name: "Agree with the rest" }).click();
await phone.waitForTimeout(300);
await phone.screenshot({ path: `${folder}/try-2b-phone-agreed.png` });
await phone.getByRole("button", { name: "Send answers" }).click();
await phone.waitForTimeout(2500);
await phone.screenshot({ path: `${folder}/try-3-phone-next-round.png` });
await wide.getByLabel("Variant A").click();
await wide.waitForTimeout(800);
await wide.screenshot({ path: `${folder}/try-4-wide-after.png` });
await wide.getByLabel("Change How long a file is kept").last().click();
await wide.waitForTimeout(500);
await wide.getByRole("radio", { name: "1 day" }).last().click();
await wide.screenshot({ path: `${folder}/try-5-wide-change.png` });
await wide.getByRole("button", { name: "Send change" }).click();
await wide.waitForTimeout(2000);
await wide.getByLabel("Variant C").click();
await wide.waitForTimeout(800);
await wide.screenshot({ path: `${folder}/try-6-wide-list.png` });
await browser.close();
