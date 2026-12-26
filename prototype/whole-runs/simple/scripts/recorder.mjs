// Runs beside the whole run. Keeps every version of the stored run, and every change of what Paseo says of its agents,
// permission prompts, Paseo workspaces and the summed cost.
import { appendFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brief, cli, OUT, readRun, runFile, usage } from "./lib.mjs";
const log = (o) => appendFileSync(path.join(OUT, "timeline.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...o }) + "\n");
let lastM = 0, lastBrief = "", lastAgents = "", lastPermits = "", lastWs = "", n = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nextCli = 0, nextCost = 0;
for (;;) {
  try {
    const f = runFile();
    if (f) {
      const m = statSync(f).mtimeMs;
      if (m !== lastM) {
        lastM = m; const run = readRun();
        if (run) { writeFileSync(path.join(OUT, "run-states", `${String(++n).padStart(4, "0")}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify(run, null, 1)); const b = brief(run); if (b !== lastBrief) log({ run: b.split("\n") }); lastBrief = b; }
      }
    }
  } catch (e) { log({ error: `run: ${e.message.slice(0, 200)}` }); }
  if (Date.now() > nextCli) {
    nextCli = Date.now() + 4000;
    try { const a = cli("ls", "--global", "--background"); const s = JSON.stringify(a.map(({ id, name, status, provider, thinking, mode }) => ({ id: id.slice(0, 8), name, status, provider, thinking, mode }))); if (s !== lastAgents) log({ agents: JSON.parse(s) }); lastAgents = s; } catch (e) { log({ error: `ls: ${e.message.slice(0, 200)}` }); }
    try { const s = JSON.stringify(cli("permit", "ls")); if (s !== lastPermits) log({ permits: JSON.parse(s) }); lastPermits = s; } catch (e) { log({ error: `permit: ${e.message.slice(0, 200)}` }); }
  }
  if (Date.now() > nextCost) { nextCost = Date.now() + 30000; try { log({ cost: +usage().total.toFixed(3) }); } catch (e) { log({ error: `cost: ${e.message}` }); } }
  await sleep(300);
}
