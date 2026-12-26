// node restart-map.mjs <draft.json>  — the restart under Work the map. Waits until one ticket agent has an open question
// round and another one is in a turn for 5 s, types a draft answer into the round, restarts with --resume, reloads the
// page, and notes whether the round and the draft are there and who was continued.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brief, cli, openRounds, OUT, paseo, readRun } from "./lib.mjs";
import { drive } from "./drive.mjs";
const here = import.meta.dirname, dir = path.join(OUT, "restart");
const shot = (n) => { try { execFileSync(path.join(here, "shot.sh"), [n]); } catch (e) { console.log(`shot ${n}: ${e.message}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = (n, o) => writeFileSync(path.join(dir, n), JSON.stringify(o, null, 1));
const onMap = () => (readRun()?.agents ?? []).filter((a) => a.ticket);
const moment = () => { const o = openRounds(readRun()).find(({ agent }) => agent.ticket && !agent.inTurn); const busy = onMap().filter((a) => a.inTurn && a.id !== o?.agent.id); return o && busy.length ? { ...o, busy } : undefined; };
const giveUp = Date.now() + 560_000;
let m, since;
for (;;) {
  m = moment(); if (!m) since = undefined; else since ??= Date.now();
  if (m && Date.now() - since > 5000) break;
  if (Date.now() > giveUp) { console.log("not yet\n" + brief(readRun())); process.exit(3); }
  await sleep(400);
}
const asker = m.agent.id;
console.log(execFileSync(process.execPath, [path.join(here, "answer.mjs"), process.argv[2], asker, "draft"], { encoding: "utf8" }));
await sleep(1500);
const ids = () => readRun().agents.flatMap((a) => [a, ...a.children]);
const roundOf = (run) => run.agents.find((a) => a.id === asker).rounds.at(-1);
const logs = (when) => { const o = {}; for (const a of ids()) { try { const { items } = cli("logs", a.id); save(`${when}-${a.id.slice(0, 8)}.json`, items); o[a.id] = items; } catch (e) { console.log(`logs ${a.id.slice(0, 8)}: ${String(e.stderr ?? e.message).slice(0, 200)}`); } } return o; };
const last = (items) => { const i = items?.at(-1); return i ? `${i.type} ${JSON.stringify(i.text ?? i.name ?? i.detail ?? "").slice(0, 160)} ${i.status ?? ""}` : "none"; };
shot("restart-1-before");
const before = logs("before");
save("ls-before.json", cli("ls", "--global", "--background"));
if (!moment()) { console.log("the moment has passed\n" + brief(readRun())); process.exit(4); }
const runBefore = readRun(); save("run-before.json", runBefore);
const at = new Date().toISOString();
console.log(`before ${at}\n${brief(runBefore)}\ndraft: ${JSON.stringify(roundOf(runBefore).answers)}`);
const cut = ids().filter((a) => a.inTurn).map((a) => a.id);
for (const id of cut) console.log(`  last item of ${id.slice(0, 8)}: ${last(before[id])}`);
console.log(paseo("restart", "--resume").replace(/http\S+/g, "<url>"));
const back = new Date().toISOString(); console.log(`back ${back}`);
const right = readRun(); save("run-right-after.json", right);
shot("restart-2-right-after");
drive(`await page.reload(); await outline.waitFor();`);
shot("restart-3-reloaded");
const title = roundOf(runBefore).questions[0].title;
const seen = drive(`${""}
const tab = runTab.getByRole("tab", { name: "Question 1: " + ${JSON.stringify(title)}, exact: true });
let shown = await tab.isVisible();
const labels = []; for (const b of await outline.getByRole("button").all()) labels.push(await b.getAttribute("aria-label"));
if (!shown) { const b = outline.getByRole("button", { name: ${JSON.stringify(m.agent.ticket.title)} }).first(); await b.click(); await tab.waitFor(); }
await tab.click();
const own = await runTab.getByRole("textbox", { name: "Own words: " + ${JSON.stringify(title)}, exact: true }).inputValue();
const picked = []; for (const r of await runTab.getByRole("radio").all()) if ((await r.getAttribute("aria-checked")) === "true") picked.push(await r.innerText());
return JSON.stringify({ shownWithoutAPress: shown, own, picked, labels }, null, 1);`);
const page = JSON.parse(JSON.parse(seen)); console.log("the round in the Run tab after the reload:", page);
shot("restart-4-round-again");
await sleep(5000);
const after = logs("after");
const runAfter = readRun(); save("run-after.json", runAfter);
const count = (items, t) => (items ?? []).filter((i) => i.type === "user_message" && JSON.stringify(i).includes(t)).length;
const table = ids().map((a) => ({ id: a.id.slice(0, 8), name: a.title ?? a.ticket?.title ?? a.stage, wasInTurn: cut.includes(a.id), byPlugin: count(after[a.id], "A restart of Paseo cut off your last turn."), byPaseo: count(after[a.id], "Resume working."), inTurnNow: a.inTurn }));
const same = roundOf(runBefore).id === roundOf(runAfter).id && !roundOf(runAfter).sent;
save("continued.json", { at, back, asker, sameRoundOpen: same, draftBefore: roundOf(runBefore).answers, draftAfter: roundOf(runAfter).answers, page, table });
console.table(table); console.log("same round still open:", same, JSON.stringify(roundOf(runAfter).answers));
for (const id of cut) console.log(`since: ${(after[id] ?? []).slice((before[id] ?? []).length).map((i) => last([i])).join("\n   ")}`);
