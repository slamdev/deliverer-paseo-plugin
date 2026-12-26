// PROTOTYPE, throwaway. Screenshots of every layout and case: node dev/prototype-shots.ts <url> <folder> [case …]
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const [url = "", folder = "shots", ...only] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
const CASES = {
  one: "Export orders as CSV",
  tickets: "Loyalty points",
  children: "Address book import",
  failed: "Faster stock report",
};

async function shoot(size: "wide" | "phone", name: keyof typeof CASES) {
  const wide = { width: 1440, height: 900 };
  const context = await browser.newContext({ viewport: wide, colorScheme: size === "wide" ? "light" : "dark" });
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  page.on("pageerror", (error) => console.log(size, name, "pageerror", error.message));
  const hideHost = () =>
    page.evaluate(`(() => {
    const w = document.createTreeWalker(document.body, 4);
    while (w.nextNode()) if (w.currentNode.data.includes("workstation-")) w.currentNode.data = "my-computer";
  })()`);
  try {
    await page.goto(url);
    await page.getByRole("button", { name: "Allow", exact: true }).click();
    const more = page.getByText(/^Show \d+ more$/);
    await page
      .getByRole("button", { name: /^Compare/ })
      .first()
      .waitFor();
    if (await more.count()) await more.click();
    await page
      .getByRole("button", { name: new RegExp(`^${CASES[name]}`) })
      .first()
      .click();
    await page.getByRole("button", { name: "Open Deliverer" }).click();
    await page.getByLabel("Variant A").waitFor();
    if (size === "phone") await page.setViewportSize({ width: 390, height: 844 });
    for (const variant of ["A", "B", "C"]) {
      await page.getByLabel(`Variant ${variant}`).click();
      await page.waitForTimeout(900);
      await hideHost();
      await page.screenshot({ path: `${folder}/${size}-${name}-${variant}.png` });
      if (variant === "C" && name !== "one") {
        await page.getByLabel("All agents of this run").click();
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${folder}/${size}-${name}-C-open.png` });
      }
    }
  } catch (error) {
    console.log(size, name, String(error).slice(0, 600));
    await page.screenshot({ path: `${folder}/${size}-${name}-error.png` });
  }
  await context.close();
}
const names = (Object.keys(CASES) as (keyof typeof CASES)[]).filter((name) => !only.length || only.includes(name));
await Promise.all(names.flatMap((name) => (["wide", "phone"] as const).map((size) => shoot(size, name))));
await browser.close();
