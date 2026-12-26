// PROTOTYPE, throwaway. Puts pictures side by side: node dev/prototype-join.ts <out.png> <height> <in.png …>
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
const [out = "", height = "844", ...files] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
const images = files.map((f) => `<img height="${height}" src="data:image/png;base64,${readFileSync(f, "base64")}">`);
await page.setContent(
  `<body style="margin:0;background:#888"><div id="x" style="display:inline-flex;gap:12px;padding:12px">${images.join("")}</div>`,
);
await page.locator("#x").screenshot({ path: out });
await browser.close();
