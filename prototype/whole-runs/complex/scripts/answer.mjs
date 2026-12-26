// node answer.mjs <answers.json> <agent id prefix> [draft]  — answers that agent's open question round in the Run tab as
// the human, one question at a time, after opening its chat by its button in the run outline.
// answers.json: [{ "pick": <label, labels or null>, "text": <own words or "">, "source": <the sheet's line, or "not on the sheet"> }, …]
// draft: goes only through the answers given and sends nothing.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { drive } from "./drive.mjs";
import { openRounds, OUT, readRun } from "./lib.mjs";
const [file0, prefix, mode] = process.argv.slice(2);
const answers = JSON.parse(readFileSync(file0, "utf8"));
const rounds = openRounds(readRun()).filter(({ agent }) => agent.id.startsWith(prefix ?? ""));
if (rounds.length !== 1) throw new Error(`${rounds.length} open rounds match "${prefix ?? ""}"`);
const { agent, round } = rounds[0];
if (!mode && answers.length !== round.questions.length) throw new Error(`${round.questions.length} questions, ${answers.length} answers`);
const file = path.join(OUT, "rounds.json");
const all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
const no = all.length + 1;
const plan = answers.map(({ pick, text }, i) => {
  const q = round.questions[i];
  const labels = (q.options ?? []).map((o) => o.label);
  if (!labels.includes(q.recommended)) labels.unshift(q.recommended);
  const indexes = [pick ?? []].flat().map((p) => { const at = labels.indexOf(p); if (at < 0) throw new Error(`No option "${p}" in question ${i + 1}: ${labels.join(" | ")}`); return at; });
  return { title: q.title, indexes, count: labels.length, text: text ?? "", multiple: q.multiple ?? false };
});
const names = { chart: "Chart", workTheMap: "Work the map", mapAgent: "Map agent", spec: "Spec", tickets: "Tickets", implement: "Implement", pr: "PR", refine: "Refine" };
const name = agent.ticket?.title ?? (agent.stage === "workTheMap" ? "Map agent" : names[agent.stage]) ?? agent.stage;
const open = `const plan = ${JSON.stringify(plan)}; const total = ${round.questions.length}; const name = ${JSON.stringify(name)};
await outline.waitFor();
const first = runTab.getByRole("tab", { name: "Question 1: " + ${JSON.stringify(round.questions[0].title)}, exact: true });
let opened = "was shown already";
if (!(await first.isVisible())) {
  // The button's name is the agent's name, a comma, and words about its state that change.
  const buttons = await outline.getByRole("button").all();
  let hit; for (const b of buttons) { const l = await b.getAttribute("aria-label"); if (l.startsWith(name + ", ")) hit = b; }
  // A stage with a single agent has one line for both.
  if (!hit) for (const b of buttons) { const l = await b.getAttribute("aria-label"); if (/question/.test(l)) hit = b; }
  opened = await hit.getAttribute("aria-label"); await hit.click(); await first.waitFor();
}
`;
const shown = JSON.parse(drive(`${open} await first.click(); return opened;`));
execFileSync(path.join(import.meta.dirname, "shot.sh"), [`round-${no}-${agent.stage}-open${mode ? "-draft" : ""}`]);
const opened = new Date().toISOString();
const said = drive(`${open}
await first.click();
for (const [i, { title, indexes, count, text, multiple }] of plan.entries()) {
  await runTab.getByText((i + 1) + " of " + total + ": " + title, { exact: true }).waitFor();
  const options = runTab.getByRole(multiple ? "checkbox" : "radio");
  // A second press takes an answer back, so an answer that is there already is left alone.
  for (let o = 0; o < count; o++) { const on = (await options.nth(o).getAttribute("aria-checked")) === "true"; const want = indexes.includes(o); if (want !== on && (want || multiple || !indexes.length)) await options.nth(o).click(); }
  const own = runTab.getByRole("textbox", { name: "Own words: " + title, exact: true });
  if ((await own.inputValue()) !== text) await own.fill(text);
  if (${!mode}) await runTab.getByRole("button", { name: i === total - 1 ? "Review" : "Next", exact: true }).click();
  else if (i < plan.length - 1) await runTab.getByRole("button", { name: "Next", exact: true }).click();
}
if (${!!mode}) return "drafted";
const review = await runTab.getByRole("list", { name: "Your answers" }).innerText();
await runTab.getByRole("button", { name: "Send answers", exact: true }).waitFor();
return review;`);
execFileSync(path.join(import.meta.dirname, "shot.sh"), [`round-${no}-${agent.stage}-${mode ? "drafted" : "review"}`]);
console.log(`opened: ${shown}\n${JSON.parse(said)}`);
if (!mode) {
  drive(`await runTab.getByRole("button", { name: "Send answers", exact: true }).click(); await first_gone();
async function first_gone() { await runTab.getByRole("tab", { name: "Question 1: " + ${JSON.stringify(round.questions[0].title)}, exact: true }).waitFor({ state: "detached" }); }`);
  const sent = new Date().toISOString();
  const now = readRun().agents.find((a) => a.id === agent.id).rounds.find((r) => r.id === round.id).sent;
  all.push({ round: no, stage: agent.stage, ticket: agent.ticket?.title, agent: agent.id, id: round.id, opened, sent, questions: round.questions.map((q, i) => ({ ...q, answer: answers[i] })) });
  writeFileSync(file, JSON.stringify(all, null, 2));
  execFileSync(process.execPath, [path.join(import.meta.dirname, "step.mjs"), "answer", `round ${no} (${name}): chat ${shown === "was shown already" ? shown : `opened by the run outline's button "${name}, …"`}; for each question the radio or checkbox by its position, fill "Own words: <title>", press Next/Review; then "Send answers"`, `the sheet is gone; stored round has sent=${now}`, "--judge", "each question had to be matched to a line of the sheet"]);
}
