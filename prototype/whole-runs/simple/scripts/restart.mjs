// Waits for the moment, notes what every agent of the run is doing, restarts Paseo, and notes who was continued.
// The moment: two child agents of Implement in a turn for 8 s, or one for 25 s after an earlier child had finished.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brief, cli, OUT, paseo, readRun } from "./lib.mjs";
const shot = (n) => { try { execFileSync(path.join(import.meta.dirname, "shot.sh"), [n]); } catch (e) { console.log(`shot ${n}: ${e.message}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = path.join(OUT, "restart"); mkdirSync(dir, { recursive: true });
const implement = () => readRun()?.agents.find((a) => a.stage === "implement");
const giveUp = Date.now() + 560_000;
const since = new Map();
let who;
for (;;) {
  const a = implement();
  const kids = a?.children ?? [];
  const now = Date.now();
  for (const c of kids) if (!c.inTurn) since.delete(c.id); else if (!since.has(c.id)) since.set(c.id, now);
  const busy = kids.filter((c) => c.inTurn);
  const min = (n) => busy.filter((c) => now - since.get(c.id) >= n).length;
  if (min(8000) >= 2 || (min(25000) >= 1 && kids.some((c) => c.lastTurn))) { who = busy; break; }
  if (a?.report) { console.log("Implement has reported: too late"); process.exit(2); }
  if (now > giveUp) { console.log("not yet\n" + brief(readRun())); process.exit(3); }
  await sleep(500);
}
const ids = () => readRun().agents.flatMap((a) => [a, ...a.children]);
const logs = (when) => { const o = {}; for (const a of ids()) { const { items } = cli("logs", a.id); writeFileSync(path.join(dir, `${when}-${a.id.slice(0, 8)}.json`), JSON.stringify(items, null, 1)); o[a.id] = items; } return o; };
const last = (items) => { const i = items.at(-1); return i ? `${i.type} ${JSON.stringify(i.text ?? i.name ?? i.detail ?? "").slice(0, 120)} ${i.status ?? ""}` : "none"; };
shot("restart-1-before");
const before = logs("before");
writeFileSync(path.join(dir, "run-before.json"), JSON.stringify(readRun(), null, 1));
writeFileSync(path.join(dir, "ls-before.json"), JSON.stringify(cli("ls", "--global", "--background"), null, 1));
console.log(`before ${new Date().toISOString()}\n${brief(readRun())}`);
for (const c of who) console.log(`  last item of ${c.title}: ${last(before[c.id])}`);
const cut = ids().filter((a) => a.inTurn).map((a) => a.id);
const at = new Date().toISOString();
console.log(`restart ${at}\n` + paseo("restart"));
console.log(`back ${new Date().toISOString()}`);
writeFileSync(path.join(dir, "run-right-after.json"), JSON.stringify(readRun(), null, 1));
shot("restart-2-right-after");
await sleep(8000);
shot("restart-3-continued");
const after = logs("after");
writeFileSync(path.join(dir, "run-after.json"), JSON.stringify(readRun(), null, 1));
const count = (items, t) => items.filter((i) => i.type === "user_message" && (i.text ?? "").includes(t)).length;
const table = ids().map((a) => ({ id: a.id.slice(0, 8), name: a.title ?? a.stage, wasInTurn: cut.includes(a.id), byPlugin: count(after[a.id] ?? [], "A restart of Paseo cut off your last turn."), byPaseo: count(after[a.id] ?? [], "Resume working.") }));
writeFileSync(path.join(dir, "continued.json"), JSON.stringify({ at, table }, null, 1));
console.table(table);
console.log(brief(readRun()));
