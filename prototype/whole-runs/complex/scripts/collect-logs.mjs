// The chat and the details of every agent of the run into logs/, for look.mjs and numbers.mjs.
import { writeFileSync } from "node:fs"; import path from "node:path"; import { cli, OUT, readRun } from "./lib.mjs";
for (const a of readRun().agents.flatMap((a) => [a, ...a.children])) for (const [cmd, ext] of [["logs", ""], ["inspect", ".inspect"]]) { try { writeFileSync(path.join(OUT, "logs", `${a.id.slice(0, 7)}${ext}.json`), JSON.stringify(cli(cmd, a.id), null, 1)); } catch (e) { console.log(a.id.slice(0, 8), cmd, String(e.stderr ?? e.message).slice(0, 200)); } }
