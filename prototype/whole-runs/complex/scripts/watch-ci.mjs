// Point 6. From the start of the PR stage to its end: what GitHub says of the PR's check, what the Run tab shows, and
// whether the PR agent is in a turn, side by side every 3 s. A screenshot at each new combination.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { cli, OUT, readRun } from "./lib.mjs";
import { drive } from "./drive.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const file = path.join(OUT, "point6.jsonl");
let last = "", shots = 0;
const giveUp = Date.now() + 50 * 60_000;
while (Date.now() < giveUp) {
  const run = readRun(); const pr = run?.agents.findLast((a) => a.stage === "pr");
  const url = run?.agents.find((a) => a.stage === "implement")?.report?.pr;
  if (!pr || !url) { await sleep(500); continue; }
  const o = { at: new Date().toISOString(), inTurn: pr.inTurn, waitsForCommand: pr.waitsForCommand ?? false, reminded: pr.reminded ?? false, reported: !!pr.report, finished: pr.finished };
  try { const v = JSON.parse(execFileSync("gh", ["pr", "view", url, "--json", "isDraft,statusCheckRollup,headRefOid"], { encoding: "utf8" })); o.draft = v.isDraft; o.checks = v.statusCheckRollup.map((c) => `${c.name}:${c.status}:${c.conclusion}`); } catch (e) { o.gh = e.message.slice(0, 100); }
  try { const a = cli("ls", "--global", "--background").find((x) => x.id === pr.id); o.paseo = { status: a?.status, backgroundWork: a?.backgroundWork, waitingOn: a?.waitingOn }; } catch {}
  try { o.outline = JSON.parse(drive(`const b = await page.getByRole("button", { name: /^Calendar(,|$)/ }).innerText().catch(() => ""); return [(await outline.getByRole("listitem").filter({ hasText: /^PR/ }).first().innerText()).replace(/\\n/g, " | "), b.replace(/\\n/g, " | ")]`)); } catch (e) { o.outline = `error ${String(e.stdout).slice(0, 150)}`; }
  appendFileSync(file, JSON.stringify(o) + "\n");
  const key = JSON.stringify([o.inTurn, o.waitsForCommand, o.checks, o.outline, o.paseo?.status, o.draft]);
  if (key !== last) { last = key; try { execFileSync(path.join(import.meta.dirname, "shot.sh"), [`point6-${++shots}`]); } catch {} }
  if (pr.finished) break;
  await sleep(2500);
}
