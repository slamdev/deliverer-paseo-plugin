// PROTOTYPE, throwaway. Puts pictures side by side: node dev/prototype-join.ts <out.png> <in.png> …
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const [out = "", ...files] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
const page = await browser.newPage({ viewport: { width: 400 * files.length, height: 860 } });
const images = files.map(
  (f) => `<img src="data:image/png;base64,${readFileSync(f).toString("base64")}" style="margin:4px">`,
);
await page.setContent(`<body style="margin:0;display:flex;background:#888">${images.join("")}`);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
