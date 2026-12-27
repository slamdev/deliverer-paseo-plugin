import { expect, test } from "vitest";
import { clearTestRepo } from "../../dev/test-repo";
import { madeUpGitHub } from "./made-up-github";

// A run left its spec, tickets, a draft and branches, one of them with characters that mean something in an address.
test("clears what a run left and keeps main", () => {
  const contents = {
    issues: [{ number: 1 }, { number: 2 }, { number: 3 }],
    openPrs: [{ number: 4, branch: "rooms" }],
    branches: ["main", "rooms", "research/ical#uid"],
  };
  expect(clearTestRepo(madeUpGitHub(contents))).toEqual({ issues: 3, prs: 1, branches: 2 });
  expect(contents).toEqual({ issues: [], openPrs: [], branches: ["main"] });
});
