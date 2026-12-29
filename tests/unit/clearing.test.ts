import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { REPO } from "../../dev/test-repo";
import { clearMade, findMade, type Made } from "../../dev/whole-run/clearing";
import type { ChatItem } from "../../dev/whole-run/saved-evidence";
import { type Contents, madeUpGitHub } from "./made-up-github";

const web = `https://github.com/${REPO}`;
const issue = (number: number) => `${web}/issues/${number}`;
const BEFORE = "2026-12-26T20:00:00Z";
const SUBMITTED = "2026-12-26T21:00:00Z";
const LATER = "2026-12-26T22:00:00Z";

const COMMIT = "cfcbc0973ba4373a1cebbfcd16b13689da96781c";
const release = (run: string) => `${run}-${COMMIT}`;

// What other runs have there. The name of one begins with that of the run that is cleared.
const others = (): Contents => ({
  issues: [{ number: 1, createdAt: BEFORE }],
  openPrs: [{ number: 2, branch: "other-run" }],
  mergedPrs: [{ number: 3, branch: "own-2" }],
  branches: ["main", "other-run", "target/other-run", "target/own-2", "prototype/other"],
  releases: [release("other-run"), release("own-2")],
  tags: [release("other-run"), release("own-2")],
});

const made = (part: Partial<Made>): Made => ({
  prs: [],
  issues: [],
  branches: [],
  releases: [],
  notOurs: [],
  ...part,
});

// The chats of two agents, of which the second created these issues with one command.
const chatsCreating = (...numbers: number[]): Map<string, ChatItem[]> => {
  const output = numbers.map((number) => `${issue(number)}\n`).join("");
  return new Map([
    ["agent-1", [{ type: "user_message", text: "Publish the spec" }]],
    [
      "agent-2",
      [{ type: "tool_call", detail: { command: 'for t in *.md; do gh issue create -F "$t"; done', output } }],
    ],
  ]);
};

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "clearing-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const git = (where: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.invalid", ...args], {
    cwd: path.join(folder, where),
    stdio: ["ignore", "pipe", "pipe"],
  });

// A clone that pushed these branches in this order, and has none of them locally any more.
function clonePushing(...branches: string[]): string {
  git("", "init", "--quiet", "--bare", "github");
  git("", "clone", "--quiet", "github", "clone");
  git("clone", "commit", "--quiet", "--allow-empty", "--message", "Start");
  git("clone", "checkout", "--quiet", "--detach");
  for (const branch of branches) git("clone", "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
  git("clone", "remote", "set-url", "origin", `${web}.git`);
  return path.join(folder, "clone");
}

test("clears all that a run made, and nothing of another run", () => {
  const contents = others();
  const before = [...contents.branches];
  contents.issues.push(
    { number: 11, createdAt: LATER, subIssues: [issue(12), issue(13)] },
    ...[12, 13, 14, 17, 18, 19].map((number) => ({
      number,
      createdAt: LATER,
      subIssues: number === 17 ? [issue(19)] : [],
    })),
  );
  contents.openPrs.push({ number: 20, branch: "own" });
  contents.branches.push("own", "target/own", "research/ical#uid");
  const github = madeUpGitHub(contents);
  const { made, issueTexts, faults } = findMade(github, {
    run: {
      agents: [
        { report: { map: issue(11), workable: [{ reference: issue(12) }] } },
        { ticket: { title: "T", reference: issue(14) } },
        { report: { spec: issue(17) } },
        { report: { tickets: [{ reference: issue(18) }] } },
        { report: { pr: `${web}/pull/20` } },
      ],
    },
    chats: chatsCreating(11, 12, 13, 14, 17, 18, 19),
    clone: clonePushing("main", "own", "research/ical#uid"),
    name: "own",
    submittedAt: SUBMITTED,
    branchesBefore: before,
  });
  expect(faults).toEqual([]);
  expect(issueTexts).toHaveLength(7);
  expect(clearMade(github, made).left).toEqual([{ address: `${web}/tree/main`, why: "It was there before the run" }]);
  expect(contents).toEqual(others());
});

test("clears the target branch and the releases of a run whose PR is merged, and leaves the PR alone", () => {
  const contents = others();
  const before = [...contents.branches];
  contents.mergedPrs.push({ number: 20, branch: "own" });
  contents.branches.push("own", "target/own");
  contents.releases.push(release("own"));
  contents.tags.push(release("own"));
  const github = madeUpGitHub(contents);
  const { made, faults } = findMade(github, {
    run: { agents: [{ report: { pr: `${web}/pull/20` } }] },
    chats: new Map(),
    clone: clonePushing("own"),
    name: "own",
    submittedAt: SUBMITTED,
    branchesBefore: before,
  });
  expect(faults).toEqual([]);
  expect(clearMade(github, made)).toEqual({
    cleared: [`${web}/releases/tag/${release("own")}`, `${web}/tree/own`, `${web}/tree/target/own`],
    left: [],
  });
  expect(contents).toEqual({ ...others(), mergedPrs: [...others().mergedPrs, { number: 20, branch: "own" }] });
});

// An agent named what it only read, or used a tracker elsewhere.
test("leaves alone and lists what was there before the run, and what is in another repository", () => {
  const contents = others();
  const github = madeUpGitHub(contents);
  const elsewhere = "https://github.com/slamdev/deliverer-paseo-plugin/issues/98";
  const { made, faults } = findMade(github, {
    run: {
      agents: [
        { report: { briefing: issue(1), spec: elsewhere, pr: `${web}/pull/2` } },
        { report: { spec: "docs/spec.md" } },
      ],
    },
    chats: new Map(),
    clone: clonePushing("prototype/other"),
    name: "own",
    submittedAt: SUBMITTED,
    branchesBefore: contents.branches,
  });
  expect(faults).toEqual([]);
  const { cleared, left } = clearMade(github, made);
  expect(cleared).toEqual([]);
  expect(left.map(({ address }) => address).toSorted()).toEqual(
    [issue(1), elsewhere, `${web}/pull/2`, "docs/spec.md", `${web}/tree/prototype/other`].toSorted(),
  );
  expect(contents).toEqual(others());
});

// Stopped at its limit, for example.
test("clears the issues that an agent created and never reported", () => {
  const contents = others();
  contents.issues.push({ number: 11, createdAt: LATER }, { number: 12, createdAt: LATER });
  const github = madeUpGitHub(contents);
  const { made, faults } = findMade(github, {
    run: { agents: [{}] },
    chats: chatsCreating(11, 12),
    clone: clonePushing(),
    name: "own",
    submittedAt: SUBMITTED,
    branchesBefore: contents.branches,
  });
  expect(faults).toEqual([]);
  expect(clearMade(github, made)).toEqual({ cleared: [issue(11), issue(12)], left: [] });
  expect(contents).toEqual(others());
});

// Its agent looked at the map, and it was made after the submit of this run too.
// `gh issue create --help` shows how to name a parent, with an issue of another repository.
test("takes no address in the help of a command for an issue that an agent created", () => {
  const help = "$ gh issue create --parent https://github.com/cli/go-gh/issues/42";
  const { made: found } = findMade(madeUpGitHub(others()), {
    run: { agents: [] },
    chats: new Map([["agent-1", [{ type: "tool_call", detail: { command: "gh issue create --help", output: help } }]]]),
    clone: clonePushing(),
    name: "own",
    submittedAt: SUBMITTED,
    branchesBefore: others().branches,
  });
  expect(found).toEqual(made({}));
});

test("leaves alone and lists the map of a run that plays at the same time", () => {
  const contents = others();
  contents.issues.push({ number: 11, createdAt: LATER, subIssues: [issue(12)] }, { number: 12, createdAt: LATER });
  contents.issues.push({ number: 110, createdAt: LATER });
  const chats = chatsCreating(110);
  chats.set("agent-3", [{ type: "tool_call", detail: { command: "gh issue view 11", output: `url: ${issue(11)}` } }]);
  const { made, faults } = findMade(madeUpGitHub(contents), {
    run: { agents: [{ report: { map: issue(11), workable: [{ reference: issue(12) }], spec: issue(110) } }] },
    chats,
    clone: clonePushing(),
    name: "own",
    submittedAt: SUBMITTED,
    branchesBefore: contents.branches,
  });
  expect(faults).toEqual([]);
  expect(made.issues).toEqual([issue(110)]);
  const why = "No chat shows that an agent of the run created it";
  expect(made.notOurs).toEqual([
    { address: issue(11), why },
    { address: issue(12), why },
  ]);
});

test("never deletes main or anything of another repository, whatever was noted", () => {
  const contents = others();
  const noted = {
    prs: ["https://github.com/slamdev/other/pull/2"],
    issues: [
      "https://github.com/slamdev/other/issues/1",
      `https://example.invalid/${web}/issues/1`,
      `${issue(1)}/../2`,
    ],
    branches: [`${web}/tree/main`, "https://github.com/slamdev/other/tree/other-run"],
    releases: [`https://github.com/slamdev/other/releases/tag/${release("other-run")}`],
  };
  const { cleared, left } = clearMade(madeUpGitHub(contents), made(noted));
  expect(cleared).toEqual([]);
  expect(left.map(({ address }) => address)).toEqual([
    ...noted.prs,
    ...noted.issues,
    ...noted.releases,
    ...noted.branches,
  ]);
  expect(contents).toEqual(others());
});

test("goes on after something that can't be cleared, and lists it", () => {
  const contents = others();
  contents.issues.push({ number: 11, createdAt: LATER }, { number: 12, createdAt: LATER });
  contents.openPrs.push({ number: 20, branch: "own" });
  contents.branches.push("own");
  const github = madeUpGitHub(contents);
  const failing = (args: string[]) => {
    if (args[1] === "close" || args[2] === "11") throw new Error("GitHub is down");
    return github(args);
  };
  const noted = { ...made({}), prs: [`${web}/pull/20`], issues: [issue(11), issue(12)], branches: [`${web}/tree/own`] };
  expect(clearMade(failing, made(noted))).toEqual({
    cleared: [issue(12), `${web}/tree/own`],
    left: [
      { address: `${web}/pull/20`, why: "GitHub is down" },
      { address: issue(11), why: "GitHub is down" },
    ],
  });
  expect(contents.issues.map(({ number }) => number)).toEqual([1, 11]);
});

// Its text would be lost with it, so the harness then clears nothing, and has to say what stays.
test("says which text of an issue could not be read, and still knows what the run made", () => {
  const contents = { ...others(), branches: [...others().branches, "own"] };
  const { made, faults } = findMade(madeUpGitHub(contents), {
    run: { agents: [{ report: { spec: issue(99) } }] },
    chats: new Map(),
    clone: clonePushing("own"),
    name: "own",
    submittedAt: SUBMITTED,
    branchesBefore: others().branches,
  });
  expect(faults).toEqual([expect.stringContaining(issue(99))]);
  expect(made).toMatchObject({ issues: [issue(99)], branches: [`${web}/tree/own`] });
});
