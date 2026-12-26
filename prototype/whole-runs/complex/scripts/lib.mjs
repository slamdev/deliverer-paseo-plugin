// Shared by the scripts of this run. WT is the worktree whose throwaway they use.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
export const WT = process.env.WT ?? process.cwd();
export const STATE = path.join(WT, ".paseo-dev/default");
export const OUT = path.resolve(import.meta.dirname, "..");
export const RUNS = path.join(STATE, "paseo/plugin-data/deliverer/runs");
export const paseo = (...args) => execFileSync(process.execPath, [path.join(WT, "dev/paseo.ts"), ...args], { cwd: WT, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
export const cli = (...args) => JSON.parse(paseo("cli", ...args, "--json"));
export function runFile() { return existsSync(RUNS) ? readdirSync(RUNS).filter((f) => f.endsWith(".json")).map((f) => path.join(RUNS, f))[0] : undefined; }
export function readRun() { const f = runFile(); if (!f) return; try { return JSON.parse(readFileSync(f, "utf8")); } catch { return; } }
// $ per million tokens: input, output, cache read, cache write for 5 minutes and for 1 hour. Anthropic's list prices.
export const PRICES = { "claude-opus-5-6": [4, 20, 0.2, 5, 8], "claude-sonnet-5-6": [2, 10, 0.1, 2.5, 4], "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125, 0.2] };
function* walk(dir) { if (!existsSync(dir)) return; for (const e of readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) yield* walk(p); else if (p.endsWith(".jsonl")) yield p; } }
// Tokens and cost per Claude session, from the transcripts in the throwaway's home. One API message has several lines
// there, each with the usage so far, so the last one of each message counts.
export function usage() {
  const sessions = {};
  const seen = new Map();
  for (const file of walk(path.join(STATE, "home/.claude/projects"))) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.includes('"usage"')) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      const m = o.message; if (o.type !== "assistant" || !m?.usage || !m.id) continue;
      seen.set(m.id, { session: o.sessionId, model: m.model, u: m.usage });
    }
  }
  for (const { session, model, u } of seen.values()) {
    const s = (sessions[session] ??= { models: {}, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, calls: 0 });
    const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0, w = u.cache_creation_input_tokens ?? 0;
    s.models[model] = (s.models[model] ?? 0) + 1; s.calls++;
    s.input += u.input_tokens ?? 0; s.output += u.output_tokens ?? 0; s.cacheRead += u.cache_read_input_tokens ?? 0; s.cacheWrite += w;
    const p = PRICES[model]; if (!p) continue;
    s.cost += ((u.input_tokens ?? 0) * p[0] + (u.output_tokens ?? 0) * p[1] + (u.cache_read_input_tokens ?? 0) * p[2] + (w - w1h) * p[3] + w1h * p[4]) / 1e6;
  }
  return { sessions, total: Object.values(sessions).reduce((a, s) => a + s.cost, 0) };
}
// What matters of the stored run, one line per agent.
export function brief(run) {
  const line = (a) => `${a.stage ?? "  child"} ${a.id.slice(0, 8)}${a.title ?? a.ticket ? ` "${a.title ?? `${a.ticket.type}: ${a.ticket.title}`}"` : ""}${a.inTurn ? " IN-TURN" : ""}${a.lastTurn ? ` last=${a.lastTurn.kind}${a.lastTurn.message ? `(${a.lastTurn.message})` : ""}` : ""}${a.reminded ? " reminded" : ""}${a.heardOfFiles ? " refused-files" : ""}${a.waitsForCommand ? " waitsForCommand" : ""}${a.report ? ` report=${JSON.stringify(a.report)}` : ""}${a.finished ? " FINISHED" : ""}${a.rounds?.length ? ` rounds=${a.rounds.map((r) => `${r.questions.length}${r.sent ? "sent" : "OPEN"}`)}` : ""}${a.startFaults ? ` faults=${JSON.stringify(a.startFaults)}` : ""}${a.cleared ? " cleared" : ""}`;
  const waiting = (run?.waitingTickets ?? []).map((t) => `  waits to start: ${t.type}: ${t.title}`);
  return [...(run?.agents ?? []).flatMap((a) => [a, ...a.children]).map(line), ...waiting].join("\n");
}
// Every open question round, with the agent that asks. On Work the map there can be several.
export const openRounds = (run) => (run?.agents ?? []).filter((a) => !a.dismissed && a.rounds.at(-1) && !a.rounds.at(-1).sent).map((agent) => ({ agent, round: agent.rounds.at(-1) }));
