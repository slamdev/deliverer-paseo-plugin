// Submits the work of the sheet word for word, taken from the sheet itself.
import { readFileSync, writeFileSync } from "node:fs"; import path from "node:path"; import { OUT, WT } from "./lib.mjs"; import { drive } from "./drive.mjs";
const work = readFileSync(path.join(WT, "docs/tech/whole-run-sheet.md"), "utf8").match(/^> (\/deliver complex .*)$/m)[1];
const at = new Date().toISOString();
console.log(work); console.log(drive(`await page.mouse.move(900, 400); await page.getByRole("textbox").fill(${JSON.stringify(work)}); await page.keyboard.press("Enter"); await outline.getByRole("listitem").first().waitFor(); return await outline.innerText();`));
writeFileSync(path.join(OUT, "submitted-at"), at + "\n"); console.log(at);
