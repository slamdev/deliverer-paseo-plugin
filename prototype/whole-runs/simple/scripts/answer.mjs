// node answer.mjs <answers.json>  — answers the open question round in the Run tab as the human, one question at a time.
// answers.json: [{ "pick": <label or null>, "text": <own words or "">, "source": <the sheet's line, or "not on the sheet"> }, …]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { drive } from "./drive.mjs";
import { OUT, readRun } from "./lib.mjs";
const answers = JSON.parse(readFileSync(process.argv[2], "utf8"));
const agent = readRun().agents.findLast((a) => a.rounds.at(-1) && !a.rounds.at(-1).sent);
const round = agent.rounds.at(-1);
if (answers.length !== round.questions.length) throw new Error(`${round.questions.length} questions, ${answers.length} answers`);
const file = path.join(OUT, "rounds.json");
const all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
const no = all.length + 1;
const plan = answers.map(({ pick, text }, i) => {
  const q = round.questions[i];
  const labels = (q.options ?? []).map((o) => o.label);
  if (!labels.includes(q.recommended)) labels.unshift(q.recommended);
  const index = pick == null ? -1 : labels.indexOf(pick);
  if (pick != null && index < 0) throw new Error(`No option "${pick}" in question ${i + 1}: ${labels.join(" | ")}`);
  return { title: q.title, index, text: text ?? "", multiple: q.multiple ?? false };
});
execFileSync(path.join(import.meta.dirname, "shot.sh"), [`round-${no}-${agent.stage}-open`]);
const opened = new Date().toISOString();
const said = drive(`const plan = ${JSON.stringify(plan)};
await outline.waitFor();
const first = runTab.getByRole("tab", { name: "Question 1: " + plan[0].title, exact: true });
await first.click();
for (const [i, { title, index, text, multiple }] of plan.entries()) {
  await runTab.getByText((i + 1) + " of " + plan.length + ": " + title, { exact: true }).waitFor();
  if (index >= 0) { const o = runTab.getByRole(multiple ? "checkbox" : "radio").nth(index); await o.click(); }
  if (text) await runTab.getByRole("textbox", { name: "Own words: " + title, exact: true }).fill(text);
  await runTab.getByRole("button", { name: i === plan.length - 1 ? "Review" : "Next", exact: true }).click();
}
const review = await runTab.getByRole("list", { name: "Your answers" }).innerText();
await runTab.getByRole("button", { name: "Send answers", exact: true }).waitFor();
return review;`);
execFileSync(path.join(import.meta.dirname, "shot.sh"), [`round-${no}-${agent.stage}-review`]);
drive(`await runTab.getByRole("button", { name: "Send answers", exact: true }).click(); await runTab.getByRole("button", { name: "Send answers", exact: true }).waitFor({ state: "detached" });`);
const sent = new Date().toISOString();
all.push({ round: no, stage: agent.stage, agent: agent.id, id: round.id, opened, sent, questions: round.questions.map((q, i) => ({ ...q, answer: answers[i] })) });
writeFileSync(file, JSON.stringify(all, null, 2));
console.log(JSON.parse(said));
execFileSync(process.execPath, [path.join(import.meta.dirname, "step.mjs"), "answer", `round ${no} (${agent.stage}): for each question press tab "Question 1", the radio or checkbox by its position, fill "Own words: <title>", press Next/Review; then "Send answers"`, `"Send answers" gone; stored round has sent=true`, "--judge", "each question had to be matched to a line of the sheet"]);
