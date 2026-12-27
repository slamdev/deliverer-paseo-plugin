import { expect, test } from "vitest";
import { readAgentTextFiles } from "../../dev/bundle-agent-texts";
import { faultsOf } from "./agent-text-faults";

test("the folder agent-texts has no fault", () => {
  const files = readAgentTextFiles();
  expect(Object.keys(files)).toContain("messages/reminder");
  expect(faultsOf(files)).toEqual([]);
});

// What an included block uses is described only there: `branch` in `shared/git`, `skill` in `shared/run`.
test("a folder has no fault with a condition, a list with fields, and a shared block that includes another one", () => {
  const files = {
    "stages/implement": `---
sent: First prompt of the Implement agent
includes:
  run: How every handoff suffix begins
values:
  spec: Web address of the spec, or null without one
  tickets: The tickets to build
  title: Title of a ticket
  isLast: Whether it is the last ticket
  branches: The branches to merge
---

{{> run}}

{{#spec}}
The spec is {{spec}}.
{{/spec}}
{{^spec}}
There is no spec.
{{/spec}}

{{#tickets}}
- {{title}}{{#isLast}}, the last one{{/isLast}}
{{/tickets}}

The branches are{{#branches}} {{.}}{{/branches}}.
`,
    "shared/run": `---
sent: At the beginning of every handoff suffix
includes:
  git: What an agent may do with Git
values:
  # Named, because an agent that only read "your skill" looked for another one.
  skill: Name of the stage's skill
usedIn:
  - stages/implement
---

You are one stage. Follow {{skill}}.

{{> git}}
`,
    "shared/git": `---
sent: To every agent that commits
values:
  branch: Branch of the run
usedIn:
  - shared/run
---

Commit on {{branch}}.
`,
  };
  expect(faultsOf(files)).toEqual([]);
});

// A small file with this frontmatter besides `sent`.
const file = (frontmatter: string, text: string) => `---\nsent: To an agent\n${frontmatter}\n---\n\n${text}\n`;
const planning = file("includes: { plan: No code yet }", "{{> plan}}");

test.each([
  [
    "a name used but not described",
    { "stages/spec": file("values: { issue: The briefing }", "{{#isMap}}\nRead {{issue}}.\n{{/isMap}}") },
    "stages/spec uses “isMap”, but `values` does not describe it",
  ],
  [
    "a name described but not used",
    { "stages/spec": file("values: { issue: The briefing, map: The map }", "Read {{issue}}.") },
    "stages/spec does not use “map”, which `values` describes",
  ],
  [
    "a name described differently in two files",
    {
      "stages/spec": file("values: { issue: The briefing }", "Read {{issue}}."),
      "stages/trim": file("values: { issue: The spec }", "Read {{issue}}."),
    },
    "stages/trim describes “issue” differently than stages/spec",
  ],
  [
    "an include without a file",
    { "stages/spec": planning },
    "stages/spec includes “plan”, but there is no file shared/plan",
  ],
  [
    "a file missing in `usedIn`",
    {
      "stages/spec": planning,
      "stages/trim": planning,
      "shared/plan": file("usedIn: [stages/spec]", "Write no code."),
    },
    "shared/plan: `usedIn` lacks stages/trim, which includes it",
  ],
  [
    "a file too many in `usedIn`",
    {
      "stages/spec": planning,
      "stages/trim": file("values: { issue: The spec }", "Read {{issue}}."),
      "shared/plan": file("usedIn: [stages/spec, stages/trim]", "Write no code."),
    },
    "shared/plan: `usedIn` names stages/trim, which does not include it",
  ],
  [
    "a shared block that nothing includes",
    { "shared/plan": file("usedIn: []", "Write no code.") },
    "Nothing includes shared/plan",
  ],
])("%s is a fault", (_, files, fault) => {
  expect(faultsOf(files)).toEqual([fault]);
});

test.each([
  ["no frontmatter", "Read the spec.\n"],
  ["YAML that breaks off at a second colon", file("values: { issue: To Spec: the briefing }", "Read {{issue}}.")],
  ["a misspelt key", file("value: { issue: The briefing }", "Read {{issue}}.")],
  ["a condition that is never closed", file("values: { issue: The briefing }", "{{#issue}}\nRead it.")],
])("the error for %s names the file", (_, text) => {
  expect(() => faultsOf({ "stages/spec": text })).toThrow("The agent text stages/spec cannot be read");
});
