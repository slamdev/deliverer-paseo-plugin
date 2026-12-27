import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { REPO } from "../../dev/test-repo";
import { clearMade, findMade, type Made } from "../../dev/whole-run/clearing";
import { type Contents, madeUpGitHub } from "./made-up-github";

const web = `https://github.com/${REPO}`;
const issue = (number: number) => `${web}/issues/${number}`;
const BEFORE = "2026-12-26T20:00:00Z";
const STARTED = "2026-12-26T21:00:00Z";
const LATER = "2026-12-26T22:00:00Z";

// What another run has there: issue 1, PR 2 and two branches.
const others = (): Contents => ({
  issues: [{ number: 1, createdAt: BEFORE }],
  openPrs: [{ number: 2, branch: "other-run" }],
  branches: ["main", "other-run", "prototype/other"],
});

const made = (part: Partial<Made>): Made => ({ prs: [], issues: [], branches: [], notOurs: [], ...part });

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

// A Complex run with a map, a spec, a ticket that only GitHub knows of under each, a PR and a research branch, beside
// another run. Its clone pushed `main` too.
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
  contents.branches.push("own", "research/ical#uid");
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
    clone: clonePushing("main", "own", "research/ical#uid"),
    name: "own",
    startedAt: STARTED,
    branchesBefore: before,
  });
  expect(faults).toEqual([]);
  expect(issueTexts).toHaveLength(7);
  expect(clearMade(github, made).left).toEqual([{ address: `${web}/tree/main`, why: "It was there before the run" }]);
  expect(contents).toEqual(others());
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
    clone: clonePushing("prototype/other"),
    name: "own",
    startedAt: STARTED,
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
  };
  const { cleared, left } = clearMade(madeUpGitHub(contents), made(noted));
  expect(cleared).toEqual([]);
  expect(left.map(({ address }) => address)).toEqual([...noted.prs, ...noted.issues, ...noted.branches]);
  expect(contents).toEqual(others());
});

test("goes on after something that can't be cleared, and lists it", () => {
  const contents = others();
  contents.issues.push({ number: 11, createdAt: LATER }, { number: 12, createdAt: LATER });
  contents.openPrs.push({ number: 20, branch: "own" });
  contents.branches.push("own");
  const github = madeUpGitHub(contents);
  const failing = (args: string[]) => {
    if (args[0] === "pr" || args[2] === "11") throw new Error("GitHub is down");
    return github(args);
  };
  const noted = { prs: [`${web}/pull/20`], issues: [issue(11), issue(12)], branches: [`${web}/tree/own`] };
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
    clone: clonePushing("own"),
    name: "own",
    startedAt: STARTED,
    branchesBefore: others().branches,
  });
  expect(faults).toEqual([expect.stringContaining(issue(99))]);
  expect(made).toMatchObject({ issues: [issue(99)], branches: [`${web}/tree/own`] });
});
