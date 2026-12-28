import { expect, test } from "vitest";
import { clearTestRepo } from "../../dev/test-repo";
import { madeUpGitHub } from "./made-up-github";

// Runs left specs, tickets, a draft, a merged PR, releases, a tag without one and branches, one of them with characters
// that mean something in an address.
test("clears what a run left and keeps main", () => {
  const contents = {
    issues: [{ number: 1 }, { number: 2 }, { number: 3 }],
    openPrs: [{ number: 4, branch: "rooms" }],
    mergedPrs: [{ number: 5, branch: "calendar" }],
    branches: ["main", "rooms", "target/rooms", "research/ical#uid"],
    releases: ["rooms-1", "calendar-1"],
    tags: ["rooms-1", "calendar-1", "v1"],
  };
  expect(clearTestRepo(madeUpGitHub(contents))).toEqual({
    issues: 3,
    prs: 1,
    branches: 3,
    releases: 2,
    tags: 3,
  });
  expect(contents).toEqual({
    issues: [],
    openPrs: [],
    mergedPrs: [{ number: 5, branch: "calendar" }],
    branches: ["main"],
    releases: [],
    tags: [],
  });
});
