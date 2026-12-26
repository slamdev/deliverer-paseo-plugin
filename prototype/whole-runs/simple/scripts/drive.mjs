// node drive.mjs '<body of an async function with page, runTab, outline>'  — runs it in the throwaway's browser and prints what it returns.
import { mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";
import { paseo, STATE } from "./lib.mjs";
export function drive(body) {
  const file = path.join(STATE, "shots", `drive-${process.pid}-${Date.now()}.js`);
  writeFileSync(file, `async (page) => { const runTab = page.getByTestId("plugin-panel-safe-area"); const outline = runTab.getByRole("list", { name: "Run outline" });\n${body}\n}`);
  return paseo("browser", "--raw", "run-code", `--filename=${file}`);
}
if (import.meta.main) { try { console.log(drive(process.argv[2])); } catch (e) { console.log(e.stdout || e.message); process.exitCode = 1; } }
