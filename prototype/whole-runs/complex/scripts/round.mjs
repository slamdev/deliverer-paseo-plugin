// node round.mjs  — prints every open question round in full, one after the other, each with its agent.
import { openRounds, readRun } from "./lib.mjs";
for (const { agent: a, round: r } of openRounds(readRun())) {
  console.log(`\n##### ${a.stage} ${a.id.slice(0, 8)} ${a.ticket ? `${a.ticket.reference} ${a.ticket.title}` : ""}`);
  for (const [i, q] of r.questions.entries()) console.log(`\n--- ${i + 1}. ${q.title}${q.multiple ? " (MULTIPLE)" : ""}\n${q.body}\n${(q.options ?? []).map((o) => `  [${o.label}] ${o.detail ?? ""}`).join("\n")}\n  RECOMMENDED: ${q.recommended} — ${q.why ?? ""}`);
}
