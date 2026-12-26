// node wait-for.mjs [event …]  — returns when the run needs the human or has moved on: an open question round, a stage
// that began or finished, a failed agent, a permission prompt, the end, $14 or 57 minutes; or after 9.5 minutes.
// Extra events: "child" (a child agent is in a turn), "command" (an agent waits for a command), "draft" (Implement reported).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brief, cli, OUT, openRounds, readRun, usage } from "./lib.mjs";
const extra = new Set(process.argv.slice(2));
const seenFile = path.join(OUT, "waited.json");
const seen = new Set(existsSync(seenFile) ? JSON.parse(readFileSync(seenFile, "utf8")) : []);
const submitted = Date.parse(readFileSync(path.join(OUT, "submitted-at"), "utf8").trim());
const until = Date.now() + 570_000;
let nextCli = 0, permits = [], cost = 0;
function events(run) {
  const e = [];
  for (const a of run?.agents ?? []) {
    const n = `${a.stage}:${a.id.slice(0, 8)}${a.ticket ? ` (${a.ticket.type}: ${a.ticket.title})` : ""}`;
    e.push(`began ${n}`);
    const open = a.rounds.at(-1); if (open && !open.sent) e.push(`question round ${open.id} by ${n}`);
    if (a.report) e.push(`reported ${n}`);
    if (a.finished) e.push(`finished ${n}`);
    if (a.startFaults) e.push(`could not start ${n}`);
    if (a.reminded) e.push(`reminded ${n}`);
    if (a.heardOfFiles) e.push(`refused report ${n}`);
    for (const c of [a, ...a.children]) if (c.lastTurn?.kind === "failed") e.push(`FAILED turn ${c.id.slice(0, 8)} ${c.endedTurnId}`);
    if (extra.has("command") && a.waitsForCommand) e.push(`waits for a command ${n}`);
    if (extra.has("child")) for (const c of a.children) if (c.inTurn) e.push(`child in turn ${c.id.slice(0, 8)}`);
  }
  for (const p of permits) e.push(`permission prompt ${p.id ?? JSON.stringify(p)}`);
  if (cost > 14) e.push("COST over $14");
  if (Date.now() - submitted > 57 * 60_000) e.push("TIME over 57 minutes");
  return e;
}
for (;;) {
  if (Date.now() > nextCli) { nextCli = Date.now() + 5000; try { permits = cli("permit", "ls"); } catch {} try { cost = usage().total; } catch {} }
  const run = readRun();
  const fresh = events(run).filter((x) => !seen.has(x));
  // An open round comes back every time until it is answered, unless "hold" is given: another agent's round may have hidden it.
  if (!extra.has("hold")) for (const { agent, round } of openRounds(run)) if (seen.has(`HELD ${round.id}`) || !fresh.some((x) => x.includes(round.id))) fresh.push(`still open: round of ${agent.stage}:${agent.id.slice(0, 8)}`);
  if (fresh.length || Date.now() > until) {
    for (const x of fresh) seen.add(x);
    writeFileSync(seenFile, JSON.stringify([...seen]));
    cost = usage().total;
    console.log(`${new Date().toISOString()}  ${((Date.now() - submitted) / 60000).toFixed(1)} min  $${cost.toFixed(2)}`);
    console.log(fresh.length ? fresh.join("\n") : "(nothing new, timed out)");
    console.log(brief(run));
    break;
  }
  await new Promise((r) => setTimeout(r, 500));
}
