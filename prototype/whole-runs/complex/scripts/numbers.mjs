import { readdirSync, readFileSync, writeFileSync } from "node:fs"; import path from "node:path"; import { OUT, STATE, usage, readRun } from "./lib.mjs";
const { sessions, total } = usage();
// first timestamp, cwd and first text of each session
const root = path.join(STATE, "home/.claude/projects"); const meta = {};
for (const e of readdirSync(root, { recursive: true })) if (String(e).endsWith(".jsonl")) for (const l of readFileSync(path.join(root, String(e)), "utf8").split("\n")) { let o; try { o = JSON.parse(l); } catch { continue; } if (!o.sessionId) continue; const m = (meta[o.sessionId] ??= { file: String(e), side: 0 }); if (o.isSidechain) m.side++; if (!m.prompt && o.type === "user" && o.message) { const c = o.message.content; m.prompt = typeof c === "string" ? c : (c.find((x) => x.type === "text")?.text ?? ""); } if (o.timestamp && (!m.first || o.timestamp < m.first)) m.first = o.timestamp; if (o.timestamp && (!m.last || o.timestamp > m.last)) m.last = o.timestamp; }
const dir = path.join(OUT, "logs"); const agents = readdirSync(dir).filter((f) => f.endsWith(".inspect.json")).map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")));
const run = readRun(); const stored = run.agents.flatMap((a) => [{ ...a, name: a.ticket?.title ?? (a.stage === "workTheMap" ? "Map agent" : a.stage) }, ...a.children.map((c) => ({ ...c, name: c.title, stage: `${a.stage} (child)` }))]);
const out = [];
for (const a of stored) {
  const i = agents.find((x) => x.Id === a.id); const log = JSON.parse(readFileSync(path.join(dir, `${a.id.slice(0, 7)}.json`), "utf8")).items; const said = (log.find((x) => x.type === "user_message")?.text !== undefined && !a.parentId ? log.find((x) => x.type === "user_message").text : log.find((x) => x.agentMessage)?.agentMessage.text ?? "").trim();
  // By the whole first prompt: parallel agents begin in the same second, and all agents of a map begin with the same skill text.
  const sid = Object.keys(meta).find((x) => meta[x].prompt && meta[x].prompt.includes(said) && said) ?? "unmatched";
  out.push({ name: a.name, stage: a.stage, id: a.id.slice(0, 8), model: i.Model, mode: i.Mode, thinking: i.Thinking, start: i.CreatedAt, end: meta[sid].last, session: sid.slice(0, 8), usedModels: sessions[sid]?.models, calls: sessions[sid]?.calls, input: sessions[sid]?.input, output: sessions[sid]?.output, cacheRead: sessions[sid]?.cacheRead, cacheWrite: sessions[sid]?.cacheWrite, cost: +sessions[sid]?.cost.toFixed(3), paseoCost: i.LastUsage?.CostUsd ?? null, children: (a.children ?? []).length, reminded: a.reminded ?? false, refusedForFiles: a.heardOfFiles ?? false, rounds: a.rounds?.length ?? 0, sidechainLines: meta[sid].side });
}
const used = new Set(out.map((o) => o.session)); 
console.table(out.map(({ start, end, session, usedModels, thinking, mode, ...o }) => ({ ...o, s: Math.round((Date.parse(end) - Date.parse(start)) / 1000), session })));
console.log("sessions not matched:", Object.keys(meta).filter((k) => !used.has(k.slice(0, 8))), "total", total);
writeFileSync(path.join(OUT, "numbers.json"), JSON.stringify({ total: +total.toFixed(3), permissionPrompts: 0, agents: out }, null, 1));
