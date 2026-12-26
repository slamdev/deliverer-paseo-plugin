// node round.mjs  — prints the open question round(s) in full.
import { readRun } from "./lib.mjs";
for (const a of readRun().agents) { const r = a.rounds.at(-1); if (r && !r.sent) console.log(JSON.stringify({ stage: a.stage, agent: a.id, id: r.id, questions: r.questions }, null, 1)); }
