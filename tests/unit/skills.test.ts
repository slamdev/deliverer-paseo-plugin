import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, onTestFinished, test } from "vitest";
import type { StoredRun } from "../../server/run-store";
import type { Rows } from "../../server/settings-rows";
import { readOwnSkills, triedSkills } from "../../server/skills";
import { firstPrompt, handoffSuffix, type Stage, STAGES } from "../../server/stages";
import { isFirstPrompt } from "../../shared/first-prompt";
import { readSkills } from "../../shared/skills";

const SKILLS = {
  wayfinder: "engineering",
  "to-spec": "engineering",
  "to-tickets": "engineering",
  "implement-spec": "engineering",
  implement: "engineering",
  pr: "engineering",
  grilling: "productivity",
  "domain-modeling": "engineering",
  prototype: "engineering",
  research: "engineering",
  tdd: "engineering",
  "codebase-design": "engineering",
  "code-review": "engineering",
};

let madeUp: string;

function write(file: string, text: string) {
  const target = path.join(madeUp, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}

const readMadeUp = () =>
  readSkills((file) => {
    const source = path.join(madeUp, file);
    return existsSync(source) ? readFileSync(source, "utf8") : null;
  });

beforeEach(() => {
  madeUp = mkdtempSync(path.join(tmpdir(), "made-up-skills-"));
  for (const [name, category] of Object.entries(SKILLS)) write(`${category}/${name}/SKILL.md`, `The ${name} skill`);
});

afterEach(() => rmSync(madeUp, { recursive: true }));

// What the plugin ships: the real skills, as the server part reads them.
test("the server part has the tried skills with their commit and its date", () => {
  expect(Object.keys(triedSkills.skills).toSorted()).toEqual(Object.keys(SKILLS).toSorted());
  for (const [name, files] of Object.entries(triedSkills.skills)) {
    expect(files["SKILL.md"]).toMatch(new RegExp(`^---\nname: ${name}\n`));
  }
  expect(triedSkills.commit).toMatch(/^[0-9a-f]{40}$/);
  expect(triedSkills.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

// Quotation marks in a suffix that quote no skill: the blocks of rules, and words of the briefing template.
const OWN_WORDS = ["Rules for this agent", "Rules for this review", "submitted as text", "None"];
// The JSON in the command for a thread on GitLab.
const GITLAB_THREAD = ["position_type", "file"];
// For Implement also the spec's heading and the input of a tool, and for Ship such an input alone.
const OWN_WORDS_OF: Partial<Record<string, string[]>> = {
  implement: ["Testing Decisions", "refs/heads/work", ...GITLAB_THREAD],
  settle: GITLAB_THREAD,
  review: GITLAB_THREAD,
  ship: ["worktree"],
};

// Every stage has reported all there is, and nothing that is filled in has quotation marks.
const run: StoredRun = {
  format: 1,
  workspaceId: "wks_1",
  work: "Visitors book a table",
  branch: "work",
  agents: [
    {
      id: "agent-1",
      stage: "implement",
      ticket: { reference: "02.md", title: "What a table costs", type: "grilling", needsHuman: true },
      skills: { from: "tried", commit: "", date: "", copy: "" },
      created: true,
      rounds: [],
      inTurn: false,
      finished: true,
      children: [],
      report: {
        briefing: "briefing.md",
        map: "map.md",
        spec: "spec.md",
        tickets: [{ reference: "01.md", title: "Visitors choose a time" }],
        pr: "https://github.com/slamdev/booking/pull/1",
      },
    },
  ],
};

const row = { provider: "claude", model: null, thinking: null, mode: null };
const rows: Rows = {
  agent: row,
  children: row,
  reviewers: [
    { kind: "codeReview", name: "Code review", row },
    { kind: "securityReview", name: "Security review", row },
    { kind: "custom", name: "Performance", prompt: "Look for slow code", row },
  ],
};

// `[...]` stands for words that the suffix leaves out.
function quotes(stage: Stage): string[] {
  const text = run.agents.map((agent) => handoffSuffix(stage, run, rows, agent)).join();
  // A sentence in bold can have quotation marks of its own.
  const sentences = /\*\*"(.+?)"\*\*/g;
  const found = [...text.matchAll(sentences), ...text.replaceAll(sentences, "").matchAll(/"([^"\n]+)"/g)];
  return found.flatMap(([, quote = ""]) => quote.split("[...]").map((part) => part.trim()));
}

const withoutEmphasis = (text: string) => text.replace(/[*`]/g, "");

// A suffix overrules sentences of its skill by quoting them, so the agent has to find them there. One without a skill has
// none to quote.
test.each(Object.entries(STAGES))("the skill of %s still says what its suffix quotes", (id, stage) => {
  const { skill: name } = stage;
  const skill = withoutEmphasis((name && triedSkills.skills[name]?.["SKILL.md"]) ?? "");
  const ownWords = [...OWN_WORDS, ...(OWN_WORDS_OF[id] ?? [])];
  const missing = quotes(stage).filter((quote) => !ownWords.includes(quote) && !skill.includes(withoutEmphasis(quote)));
  expect(missing).toEqual([]);
});

// What the test above looks for, so that it can't pass by finding nothing.
test("Spec's suffix quotes its skill", () => {
  expect(STAGES.spec && quotes(STAGES.spec)).toEqual([
    "Do NOT interview the user",
    "Testing Decisions",
    "the current conversation",
    "Further Notes",
  ]);
});

test("Settle's suffix quotes its skill", () => {
  expect(quotes(STAGES.settle).filter((quote) => !GITLAB_THREAD.includes(quote))).toEqual([
    "Interview the user relentlessly until you reach a shared understanding.",
    "Ask the whole frontier in one round",
    "Do not act on it until the user confirms you have reached a shared understanding.",
    "Rules for this agent",
  ]);
});

// Without a skill, a first prompt begins with the suffix.
const SKILL_OF: Record<keyof typeof STAGES, keyof typeof SKILLS | null> = {
  refine: "wayfinder",
  ticketAgent: "wayfinder",
  mapAgent: "wayfinder",
  spec: "to-spec",
  trim: "grilling",
  tickets: "to-tickets",
  implement: "implement-spec",
  settle: "grilling",
  review: null,
  pr: "pr",
  ship: null,
};

// The stored prompts of the server tests hold only the suffix.
test.each(Object.entries(SKILL_OF))("the first prompt of %s begins with the text of its skill, %s", (id, skill) => {
  const file = (skill && triedSkills.skills[skill]?.["SKILL.md"]) ?? "";
  const text = file.slice(file.indexOf("\n---\n") + "\n---\n".length).trim();
  const beginning = `${skill ? `${text}\n\n---\n\n` : ""}# This run\n`;
  const prompts = run.agents.map((agent) =>
    firstPrompt(STAGES[id as keyof typeof STAGES], triedSkills.skills, run, rows, agent),
  );
  expect(prompts.map((prompt) => prompt.slice(0, beginning.length))).toEqual([beginning]);
});

// The beginning comes from `agent-texts`, and what the client part looks for doesn't.
test.each(Object.entries(STAGES))("the client part recognises the first prompt of %s", (_, stage) => {
  const prompts = run.agents.map((agent) => firstPrompt(stage, triedSkills.skills, run, rows, agent));
  expect(prompts.map(isFirstPrompt)).toEqual([true]);
});

// A linked file that links on to another one, with and without a leading "./" or an anchor.
test("a skill brings every file it links to, and no other", () => {
  write(
    "engineering/tdd/SKILL.md",
    "See [tests](./tests.md#good) and [the web](https://example.com/a.md) [here](#here).",
  );
  write("engineering/tdd/tests.md", "Then [mocking](more/mocking.md), or back to [the skill](SKILL.md).");
  write("engineering/tdd/more/mocking.md", "Mock little, as [the tests](../tests.md) do");
  write("engineering/tdd/CREDITS.md", "Nobody links here");
  const { skills, missing } = readMadeUp();
  expect(Object.keys(skills.tdd ?? {})).toEqual(["SKILL.md", "tests.md", "more/mocking.md"]);
  expect(missing).toEqual([]);
});

// Upstream renames, moves or deletes a skill.
test("names a skill of the 13 that is missing", () => {
  rmSync(path.join(madeUp, "engineering/to-spec"), { recursive: true });
  expect(readMadeUp().missing).toEqual(["engineering/to-spec/SKILL.md"]);
});

// Upstream deletes a file and forgets the link to it.
test("names a file that a skill links to and that is missing", () => {
  write("engineering/tdd/SKILL.md", "See [mocking](mocking.md) and [tests](tests.md).");
  write("engineering/tdd/tests.md", "Don't overdo [mocking](mocking.md)");
  expect(readMadeUp().missing).toEqual(["engineering/tdd/mocking.md (linked from SKILL.md)"]);
});

// Links in code show how to write a link, and lead nowhere.
test("skips links inside code", () => {
  write(
    "engineering/tdd/SKILL.md",
    "Write `[x](inline.md)`.\n\n````markdown\n[a](a.md)\n```sh\n```\n[b](b.md)\n````\n\n  ```\n  [c](c.md)\n  ```\n\n[Tests](tests.md)",
  );
  write("engineering/tdd/tests.md", "Good tests");
  expect(Object.keys(readMadeUp().skills.tdd ?? {})).toEqual(["SKILL.md", "tests.md"]);
});

// In code, an index before a call reads like a link.
test("follows no link in a file that isn't Markdown", () => {
  write("engineering/tdd/SKILL.md", "Run [the check](check.mjs)");
  write("engineering/tdd/check.mjs", "handlers[name](event);");
  const { skills, missing } = readMadeUp();
  expect(Object.keys(skills.tdd ?? {})).toEqual(["SKILL.md", "check.mjs"]);
  expect(missing).toEqual([]);
});

test("links to folders, with escaped characters and in angle brackets name what is there", () => {
  write("engineering/tdd/examples/one.md", "Nobody links here");
  write("engineering/tdd/good tests.md", "Good tests");
  write(
    "engineering/tdd/SKILL.md",
    "[1](examples/) [2](examples) [3](good%20tests.md) [4](<good tests.md>) [5](/etc/hosts) [6](#top) [7](mailto:a@b.c)",
  );
  const directory = mkdtempSync(path.join(tmpdir(), "own-skills-"));
  onTestFinished(() => rmSync(directory, { recursive: true }));
  cpSync(madeUp, path.join(directory, "skills"), { recursive: true });
  const { skills, reasons } = readOwnSkills(directory);
  expect(reasons).toEqual([]);
  expect(Object.keys(skills.tdd ?? {})).toEqual(["SKILL.md", "good tests.md"]);
});
