// node step.mjs <kind> <did> <sawDone> [--judge <why>] [--at <iso>]
import { appendFileSync } from "node:fs";
import path from "node:path";
const a = process.argv.slice(2);
const opt = (n) => { const i = a.indexOf(n); return i < 0 ? undefined : a.splice(i, 2)[1]; };
const why = opt("--judge"), at = opt("--at") ?? new Date().toISOString();
const [kind, did, sawDone] = a;
appendFileSync(path.join(import.meta.dirname, "../steps.jsonl"), JSON.stringify({ at, kind, did, sawDone, judgement: why !== undefined, ...(why && { why }) }) + "\n");
