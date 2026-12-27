import { expect, test } from "vitest";
import { checkAnswers } from "../../dev/made-up-human";
import rounds from "./recorded-rounds.json";

// What the human of the two recorded whole runs answered, among it own words alone and several picks.
test.each(rounds)("takes the recorded answers of round $name", ({ questions, answers }) => {
  expect(checkAnswers(questions, { answers })).toEqual({ answers });
});

const room = { title: "Room", options: [{ label: "Kitchen" }, { label: "Hall" }], recommended: "Kitchen" };
const apps = { ...room, title: "Apps", multiple: true, recommended: "Both: they are the usual ones" };
const kitchen = { pick: ["Kitchen"], text: "", source: "not on the sheet" };

test("takes a recommendation that is not among the options, by its whole text", () => {
  const answers = [{ ...kitchen, pick: [apps.recommended] }];
  expect(checkAnswers([apps], { answers })).toEqual({ answers });
});

test.each([
  ["too few answers", [kitchen], "Each question needs one answer: 2 are needed, 1 given"],
  ["a label that does not exist", [kitchen, { ...kitchen, pick: ["Both"] }], 'Question 2 "Apps" has no option "Both"'],
  [
    "two picks for a single choice",
    [{ ...kitchen, pick: ["Kitchen", "Hall"] }, kitchen],
    'Question 1 "Room" takes one option at most, but 2 are picked',
  ],
  ["an empty answer", [kitchen, { ...kitchen, pick: [], text: " " }], 'Question 2 "Apps" is not answered'],
])("refuses %s", (_, answers, fault) => {
  expect(checkAnswers([room, apps], { answers })).toEqual({ faults: [fault] });
});
