import { expect, test } from "vitest";
import { fillIn, type Values } from "../../server/agent-texts";

// Fills in a made-up text, beside made-up shared blocks.
const fill = (text: string, values: Values = {}, blocks: Record<string, string> = {}) => {
  const shared = Object.entries(blocks).map(([name, block]) => [`shared/${name}`, block]);
  return fillIn({ "stages/spec": text, ...Object.fromEntries(shared) }, "stages/spec", values);
};

// Also what Mustache would escape for HTML, and what it or `replace` would read as its own.
test("a value goes in as it is", () => {
  const work = "<b>Tables</b> & \"chairs\" 'n' `/` = {{spec}} {{> run}} $& $1";
  expect(fill("The work is {{work}}.\n", { work })).toBe(`The work is ${work}.`);
});

test.each([
  ["a value", "The spec is {{spec}}.\n"],
  ["a condition", "{{#spec}}\nRead the spec.\n{{/spec}}\n"],
  ["a condition for its absence", "{{^spec}}\nThere is no spec.\n{{/spec}}\n"],
  ["a list item", "{{#tickets}}\n- {{title}}: {{spec}}\n{{/tickets}}\n"],
  ["a condition in a list item", "{{#tickets}}\n- {{title}}{{#spec}} of a spec{{/spec}}\n{{/tickets}}\n"],
  ["a condition for its absence in a list item", "{{#tickets}}\n- {{title}}{{^spec}} alone{{/spec}}\n{{/tickets}}\n"],
  ["a shared block", "{{> plan}}\n"],
])("a name that was not passed in is an error in %s", (_, text) => {
  const tickets = [{ title: "Visitors choose a time" }];
  const blocks = { plan: "Plan from {{spec}}.\n" };
  const message = "The agent text stages/spec was not given “spec”";
  expect(() => fill(text, { tickets }, blocks)).toThrow(message);
  expect(() => fill(text, { tickets, spec: undefined as never }, blocks)).toThrow(message);
});

// The item's own field counts, not the value of the same name outside the list.
test("undefined in a list item is an error", () => {
  const tickets = [{ title: undefined as never }];
  expect(() => fill("{{#tickets}}\n- {{title}}\n{{/tickets}}\n", { title: "Tables", tickets })).toThrow("“title”");
  expect(() => fill("{{#names}}\n- {{.}}\n{{/names}}\n", { names: [undefined as never] })).toThrow("“.”");
});

test.each([null, false])("%s says that something is missing on purpose", (spec) => {
  const text = "{{#spec}}\nRead the spec.\n{{/spec}}\n{{^spec}}\nThere is no spec.\n{{/spec}}\n";
  expect(fill(text, { spec })).toBe("There is no spec.");
  expect(
    fill("{{#tickets}}\n- {{title}}{{#spec}} of {{spec}}{{/spec}}\n{{/tickets}}\n", {
      tickets: [{ title: "Tables", spec }],
    }),
  ).toBe("- Tables");
});

test("null leaves its place empty", () => {
  expect(fill("The spec is {{spec}}.\n", { spec: null })).toBe("The spec is .");
});

test("an include or a text without a file is an error", () => {
  expect(() => fill("{{> plan}}\n")).toThrow("There is no agent text shared/plan");
  expect(() => fill("{{> run}}\n", {}, { run: "{{> plan}}\n" })).toThrow("There is no agent text shared/plan");
  expect(() => fillIn({}, "stages/spec", {})).toThrow("There is no agent text stages/spec");
});

test("only the line break at the file's end is left out", () => {
  expect(fill("One\n\nTwo\n")).toBe("One\n\nTwo");
  expect(fill("{{> plan}}\n", {}, { plan: "Plan only.\n" })).toBe("Plan only.");
  expect(fill("{{work}}\n", { work: "Tables\n" })).toBe("Tables\n");
});

test("an include on a line of its own gives its indentation to every line that isn't empty", () => {
  const blocks = {
    steps: "First:\n\n- Look\n  - Closely\n\n{{> last}}\n",
    last: "Then {{act}}.\n{{#isLate}}\nHurry.\n{{/isLate}}\n",
  };
  const text = "1. Begin.\n\n   {{> steps}}\n\n2. End.\n";
  expect(fill(text, { act: "post", isLate: true }, blocks)).toBe(
    "1. Begin.\n\n   First:\n\n   - Look\n     - Closely\n\n   Then post.\n   Hurry.\n\n2. End.",
  );
});

test("a list repeats its lines for each item, which also knows the values around it", () => {
  const text = "{{#tickets}}\n- {{title}} of {{spec}}\n{{/tickets}}\n{{^tickets}}\nNo ticket.\n{{/tickets}}\nGo on.\n";
  const tickets = [{ title: "Tables" }, { title: "Chairs" }];
  expect(fill(text, { spec: "spec.md", tickets })).toBe("- Tables of spec.md\n- Chairs of spec.md\nGo on.");
  expect(fill(text, { spec: "spec.md", tickets: [] })).toBe("No ticket.\nGo on.");
  expect(fill("{{#branches}}`{{.}}` {{/branches}}\n", { branches: ["a&b", "c"] })).toBe("`a&b` `c` ");
});

test("a condition in a shared block chooses between wordings", () => {
  const blocks = { run: "You are {{#skill}}one stage. Follow `{{skill}}`.{{/skill}}{{^skill}}one stage.{{/skill}}\n" };
  expect(fill("{{> run}}\n\nBegin.\n", { skill: "to-spec" }, blocks)).toBe(
    "You are one stage. Follow `to-spec`.\n\nBegin.",
  );
  expect(fill("{{> run}}\n\nBegin.\n", { skill: null }, blocks)).toBe("You are one stage.\n\nBegin.");
});
