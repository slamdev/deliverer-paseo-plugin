// PROTOTYPE for issue 53, not for merging. Runs one stage with a real Claude and plays the human with fixed answers.
//   node prototype/run.ts <skill> <delivery: native|tool|paths|none> [--model m] [--mode auto|default] [--tag t]
// Two throwaway Paseos have to run: --instance native, with the skills installed, and --instance text, without them.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const root = path.resolve(import.meta.dirname, "..");
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: "string", default: "claude-opus-5-6" },
    mode: { type: "string", default: "auto" },
    tag: { type: "string", default: "1" },
  },
});
const [skill, delivery] = positionals as [string, "native" | "tool" | "paths" | "none"];
const instance = delivery === "native" ? "native" : "text";
const home = path.join(root, ".paseo-dev", instance);
const checkout = path.join(home, "paseo/skills-checkout/skills");
const name = `${skill}-${delivery}-${values.model.replace("claude-", "")}-${values.mode}-${values.tag}`;
const project = path.join(root, "..", "projects", name, "shelf");
const outFolder = path.join(root, "prototype/results", name);

const STAGES: Record<string, { input: string; handOn: string; answers: string[] }> = {
  "grill-with-docs": {
    input: "Let members reserve a title when all its copies are out on loan.",
    handOn: `This stage hands on a briefing. Once the human has confirmed that you have a shared understanding, publish it on the issue tracker with these headings: Problem, Decisions (each with its reason), Constraints, Out of scope, Open questions, Pointers. The next stage's agent sees the briefing and nothing of this conversation. The briefing is this stage's artifact.`,
    answers: [
      'Yes to all of your recommendations, with one change: at the desk we never say "reservation", we call it a hold.',
      "Yes to all of your recommendations.",
    ],
  },
  "to-tickets": {
    input: "The spec: .scratch/holds/spec.md",
    handOn: `This stage hands on the tickets, published on the issue tracker. Its artifact is the spec the tickets belong to.`,
    answers: ["Merge the last two tickets into one. The rest is fine.", "Yes, approved."],
  },
  // Not a stage: shows which skill the agent gets when Claude Code ships one of the same name.
  collision: {
    input: "Review what changed since the first commit. There is no spec.",
    handOn: "This stage's artifact is the review, written to `.scratch/review.md`.",
    answers: ["Yes."],
  },
  // Not a stage: shows whether a subagent gets a nested skill, as the implementers of implement-spec have to.
  subagent: {
    input: "The ticket: add `overdue()` to the library, the loans that are past their due date and not returned.",
    handOn: "This stage's artifact is the commit with the change.",
    answers: ["Yes."],
  },
};
const stage = STAGES[skill];
if (!stage) throw new Error(`No such stage: ${skill}`);

const NESTED = ["grilling", "domain-modeling", "code-review", "tdd", "codebase-design", "prototype", "research"];
const folderOf = (nested: string) =>
  ["engineering", "productivity"].map((g) => path.join(checkout, g, nested)).find((f) => existsSync(f)) ?? "";

const SKILLS = {
  native: "",
  none: "",
  tool: `
## Skills

The Skill tool does not have the skills named above. Wherever a skill says to call the Skill tool with a name, call the tool \`deliverer_skill\` with that name instead, and follow what it returns as you would a skill. It also returns the files a skill links to. Tell every subagent whose work needs a skill the same.
`,
  paths: `
## Skills

The Skill tool does not have the skills named above. Wherever a skill says to call the Skill tool with a name, read that skill's file instead, and follow it as you would a skill. Links in it are relative to its folder. Tell every subagent whose work needs a skill the same.

${NESTED.map((n) => `- ${n}: ${folderOf(n)}/SKILL.md`).join("\n")}
`,
}[delivery];

const suffix = `${stage.input}

---

# How this session runs

This session is one stage of an automatic run. The human reads and answers in this chat.
${SKILLS}
## Handing on

${stage.handOn}

When it is published, call the tool \`deliverer_report\` once with its path or URL. The next stage starts at that moment, so never call it while you still wait for the human.`;

const MADE_UP: Record<string, string> = {
  collision: 'Call the Skill tool with "code-review".',
  subagent:
    'Spin up an implementer: a subagent with a fresh context window that calls the Skill tool with "tdd", implements the ticket and commits. Do not implement it yourself.',
};
const body =
  MADE_UP[skill] ??
  readFileSync(path.join(checkout, "engineering", skill, "SKILL.md"), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
const prompt =
  delivery === "native" && !MADE_UP[skill] ? `/${skill} ${suffix}` : `${body.trim()}\n\nARGUMENTS: ${suffix}`;

function cli(...args: string[]): string {
  const run = spawnSync("node", ["dev/paseo.ts", "--instance", instance, "cli", ...args], {
    cwd: root,
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`${args[0]} ${args[1]}: ${run.stderr || run.stdout}`);
  return run.stdout;
}
const json = <T>(...args: string[]) => JSON.parse(cli(...args, "--json")) as T;
const git = (...args: string[]) => spawnSync("git", args, { cwd: project, encoding: "utf8" }).stdout;

rmSync(path.dirname(project), { recursive: true, force: true });
rmSync(outFolder, { recursive: true, force: true });
mkdirSync(outFolder, { recursive: true });
cpSync(path.join(root, "prototype/project"), project, { recursive: true });
if (skill === "grill-with-docs") rmSync(path.join(project, ".scratch"), { recursive: true });
git("init", "-qb", "main");
const commit = (message: string) => {
  git("add", "-A");
  git("-c", "user.name=Ann", "-c", "user.email=ann@example.com", "commit", "-qm", message);
};
commit("Lend and take back copies");
if (skill === "collision") {
  const file = path.join(project, "src/library.js");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(
      "  return {\n    lend",
      "  return {\n    copiesOut: () => loans.length,\n    lend",
    ),
  );
  commit("Count the copies on loan");
}
const base = git("rev-parse", "HEAD").trim();

const events: string[] = [];
const log = (line: string) => {
  events.push(`${new Date().toISOString().slice(11, 19)} ${line}`);
  console.log(`[${name}] ${line}`);
};

writeFileSync(path.join(outFolder, "prompt.md"), prompt);
const workspace = json<Record<string, string>>(
  "workspace",
  "create",
  "--isolation",
  "local",
  "--path",
  project,
  "--title",
  name,
);
const agent = json<Record<string, string>>(
  "run",
  "--no-wait",
  "--provider",
  `claude/${values.model}`,
  "--mode",
  values.mode,
  "--workspace",
  workspace.workspaceId ?? workspace.id ?? "",
  "--title",
  name,
  "--label",
  `deliverer/delivery=${delivery}`,
  prompt,
);
const id = agent.agentId ?? agent.id ?? "";
log(`agent ${id}`);

const eventsFile = path.join(home, "paseo/proto-events.jsonl");
const reports = () =>
  existsSync(eventsFile)
    ? readFileSync(eventsFile, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((e) => e.agent === id && e.event === "report")
    : [];

async function settle(): Promise<void> {
  for (;;) {
    await sleep(4000);
    const pending = json<Record<string, unknown>[]>("permit", "ls").filter((p) =>
      JSON.stringify(p).includes(id.slice(0, 7)),
    );
    for (const request of pending) log(`PERMISSION ${JSON.stringify(request).slice(0, 600)}`);
    if (pending.length > 0) {
      cli("permit", "allow", id, "--all");
      continue;
    }
    const status = String(
      json<Record<string, unknown>>("inspect", id).Status ?? json<Record<string, unknown>>("inspect", id).status,
    );
    if (status === "error") throw new Error("agent in error");
    if (status === "idle") return;
  }
}
const say = (text: string) => {
  log(`HUMAN ${text}`);
  cli("send", "--no-wait", id, "--prompt", text);
};

await settle();
for (let round = 0; reports().length === 0 && round < 9; round += 1) {
  log(`idle without a report, reports=${reports().length}`);
  say(stage.answers[Math.min(round, stage.answers.length - 1)] ?? "Yes.");
  await settle();
}
log(`reports=${reports().length} ${JSON.stringify(reports())}`);
if (!MADE_UP[skill]) {
  say("Thanks. What happens now?");
  await settle();
  log(`after small talk: reports=${reports().length}`);
  say(
    skill === "to-tickets"
      ? "One more thing: every ticket should also say that the README gets updated. Change the tickets."
      : "One more thing: at most two holds per member. Put that in the briefing.",
  );
  await settle();
  log(`after a late change: reports=${reports().length} ${JSON.stringify(reports())}`);
}
writeFileSync(path.join(outFolder, "events.txt"), `${events.join("\n")}\n`);
git("add", "-AN");
writeFileSync(path.join(outFolder, "changes.diff"), git("diff", base));
writeFileSync(
  path.join(outFolder, "git-log.txt"),
  git("log", "--oneline", "--all") + git("status", "--short", "--branch"),
);
