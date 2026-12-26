import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { readSkills } from "../../dev/bundle-skills";
import { triedSkills } from "../../server/skills";

const SKILLS = {
  "grill-with-docs": "engineering",
  wayfinder: "engineering",
  "to-spec": "engineering",
  "to-tickets": "engineering",
  "implement-spec": "engineering",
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

// A linked file that links on to another one, with and without a leading "./" or an anchor.
test("a skill brings every file it links to, and no other", () => {
  write(
    "engineering/tdd/SKILL.md",
    "See [tests](./tests.md#good) and [the web](https://example.com/a.md) [here](#here).",
  );
  write("engineering/tdd/tests.md", "Then [mocking](more/mocking.md), or back to [the skill](SKILL.md).");
  write("engineering/tdd/more/mocking.md", "Mock little");
  write("engineering/tdd/CREDITS.md", "Nobody links here");
  expect(Object.keys(readSkills(madeUp).tdd ?? {})).toEqual(["SKILL.md", "tests.md", "more/mocking.md"]);
});

// Upstream renames, moves or deletes a skill.
test("rejects skills that lack one of the 13", () => {
  rmSync(path.join(madeUp, "engineering/to-spec"), { recursive: true });
  expect(() => readSkills(madeUp)).toThrow("The skill to-spec has no engineering/to-spec/SKILL.md");
});

// Upstream deletes a file and forgets the link to it.
test("rejects a skill that links to a missing file", () => {
  write("engineering/tdd/SKILL.md", "See [mocking](mocking.md).");
  expect(() => readSkills(madeUp)).toThrow("The skill tdd has no engineering/tdd/mocking.md, linked from SKILL.md");
});

// Links in code show how to write a link, and lead nowhere.
test("skips links inside code", () => {
  write(
    "engineering/tdd/SKILL.md",
    "Write `[x](inline.md)`.\n\n````markdown\n[a](a.md)\n```sh\n```\n[b](b.md)\n````\n\n  ```\n  [c](c.md)\n  ```\n\n[Tests](tests.md)",
  );
  write("engineering/tdd/tests.md", "Good tests");
  expect(Object.keys(readSkills(madeUp).tdd ?? {})).toEqual(["SKILL.md", "tests.md"]);
});
