// PROTOTYPE, throwaway. Puts pictures side by side: node dev/prototype-join.ts <out.png> <in.png> …
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const [out = "", ...files] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
const page = await browser.newPage({ viewport: { width: 400 * files.length, height: 784 } });
// The top of a phone picture names the machine, so it is cut off.
const images = files.map(
  (f) =>
    `<div style="height:776px;overflow:hidden;margin:4px"><img src="data:image/png;base64,${readFileSync(f).toString("base64")}" style="margin-top:-68px"></div>`,
);
await page.setContent(`<body style="margin:0;display:flex;background:#888">${images.join("")}`);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
