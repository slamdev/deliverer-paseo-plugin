import { execFileSync } from "node:child_process";
import { reasonOf } from "../../shared/reason-of.ts";
import {
  closePr,
  deleteBranch,
  deleteIssue,
  deleteReleaseWithTag,
  type Gh,
  IN_REPO,
  listBranches,
  listReleasesOf,
  listSubIssues,
  readLines,
  REPO,
  targetOf,
} from "../test-repo.ts";
import type { ChatItem } from "./saved-evidence.ts";
import type { StoredRun } from "./stored-run.ts";

export interface NotCleared {
  // Its web address, or what else an agent reported in place of one.
  address: string;
  why: string;
}

/** What belongs to a run on GitHub, as web addresses. */
export interface Made {
  prs: string[];
  issues: string[];
  branches: string[];
  releases: string[];
  // What an agent of the run reported or pushed to, although the run didn't make it.
  notOurs: NotCleared[];
}

interface Known {
  run: { agents: Pick<StoredRun["agents"][number], "ticket" | "report">[] };
  // The saved chats of the run's agents.
  chats: Map<string, ChatItem[]>;
  // The folder of the run's clone.
  clone: string;
  // The run's own branch.
  name: string;
  // Nothing that was there by then is the run's.
  submittedAt: string;
  branchesBefore: string[];
}

const ADDRESS = `https://github.com/${REPO}`;
const FORMS = { pull: /^\d+$/, issues: /^\d+$/, tree: /^.+$/, "releases/tag": /^.+$/ };

// The number or the branch, or `undefined` for what is not in the test repository.
function idOf(address: string, kind: keyof typeof FORMS): string | undefined {
  const start = `${ADDRESS}/${kind}/`;
  const id = address.startsWith(start) ? address.slice(start.length) : "";
  return FORMS[kind].test(id) ? id : undefined;
}

const git = (clone: string, ...args: string[]) =>
  execFileSync("git", ["-C", clone, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    .split("\n")
    .filter(Boolean);

// Git notes a push in the log of the remote-tracking branch, which outlives the worktree and the local branch.
function readPushedBranches(clone: string): string[] {
  return git(clone, "remote").flatMap((remote) => {
    const [url = ""] = git(clone, "remote", "get-url", "--push", remote);
    // An address that a login was written into still means the same repository, and is printed.
    const repository = url
      .replace(/^git@github\.com:/, "https://github.com/")
      .replace(/^(https:\/\/)[^/]*@/, "$1")
      .replace(/\.git$/, "");
    const start = `refs/remotes/${remote}/`;
    return git(clone, "for-each-ref", "--format=%(refname)", start)
      .filter(
        (ref) => ref !== `${start}HEAD` && git(clone, "reflog", "show", "--format=%gs", ref).includes("update by push"),
      )
      .map((ref) => `${repository}/tree/${ref.slice(start.length)}`);
  });
}

const CREATES_ISSUE = /\bgh issue (?:create|new)\b/;

// The issues that a shell command which creates some has printed. In six runs these were all that they had made, and none
// of a run beside them. The help of the command shows it with the address of a real issue.
function readCreatedIssues(chats: Known["chats"]): Set<string> {
  const outputs = [...chats.values()].flat().flatMap(({ detail: { command, output } = {} }) => {
    return typeof command === "string" && CREATES_ISSUE.test(command) && typeof output === "string" ? [output] : [];
  });
  const lines = outputs.flatMap((output) => output.split("\n")).filter((line) => !CREATES_ISSUE.test(line));
  return new Set(lines.flatMap((line) => line.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+/g) ?? []));
}

/** Finds what a run made, once its agents can't make more. A fault is something that could not be read. */
export function findMade(gh: Gh, { run, chats, clone, name, submittedAt, branchesBefore }: Known) {
  const made: Made = { prs: [], issues: [], branches: [], releases: [], notOurs: [] };
  const issueTexts: unknown[] = [];
  const faults: string[] = [];
  function read<Value>(what: string, act: () => Value): Value | undefined {
    try {
      return act();
    } catch (error) {
      faults.push(`${what}: ${reasonOf(error)}`);
      return undefined;
    }
  }

  const reports = run.agents.flatMap(({ report }) => report ?? []);
  const parents = reports.flatMap(({ map, spec }) => [map, spec]);
  const others = [
    ...reports.flatMap(({ briefing, workable = [], tickets = [] }) => [
      briefing,
      ...[...workable, ...tickets].map(({ reference }) => reference),
    ]),
    ...run.agents.map(({ ticket }) => ticket?.reference),
  ];
  const created = readCreatedIssues(chats);
  const seen = new Set<string>();
  function addIssue(address: string, isParent: boolean): void {
    if (seen.has(address)) return;
    seen.add(address);
    const number = idOf(address, "issues");
    if (number === undefined) {
      made.issues.push(address);
      return;
    }
    const issue = read(`text of ${address}`, () => {
      const fields = "url,title,state,createdAt,body,comments";
      return JSON.parse(gh(["issue", "view", number, ...IN_REPO, "--json", fields])) as { createdAt: string };
    });
    // An agent can name what another run made, and what is deleted here can't be brought back.
    if (issue && Date.parse(issue.createdAt) < Date.parse(submittedAt)) {
      made.notOurs.push({ address, why: "It was there before the run" });
      return;
    }
    // Another run that plays at the same time also makes issues after this one's submit.
    if (issue && !created.has(address)) {
      made.notOurs.push({ address, why: "No chat shows that an agent of the run created it" });
      return;
    }
    made.issues.push(address);
    if (!issue) return;
    issueTexts.push(issue);
    if (!isParent) return;
    for (const child of read(`sub-issues of ${address}`, () => listSubIssues(gh, number)) ?? []) addIssue(child, false);
  }
  for (const address of parents) if (address !== undefined) addIssue(address, true);
  for (const address of others) if (address !== undefined) addIssue(address, false);
  // Those of a stage that never got to report.
  for (const address of created) addIssue(address, false);

  const ownPrs = read("PR", () =>
    readLines(gh, ["pr", "list", ...IN_REPO, "--head", name, "--state", "all", "--json", "url", "--jq", ".[].url"]),
  );
  made.prs.push(...(ownPrs ?? []));
  for (const address of new Set(reports.flatMap(({ pr }) => pr ?? []))) {
    if (made.prs.includes(address)) continue;
    if (ownPrs && idOf(address, "pull") !== undefined) {
      made.notOurs.push({ address, why: "It is not from the run's branch" });
    } else made.prs.push(address);
  }

  const pushed = read("pushed branches", () => readPushedBranches(clone)) ?? [];
  const there = read("branches", () => listBranches(gh));
  for (const address of new Set([`${ADDRESS}/tree/${name}`, ...pushed, `${ADDRESS}/tree/${targetOf(name)}`])) {
    const branch = idOf(address, "tree");
    if (branch !== undefined && branchesBefore.includes(branch)) {
      made.notOurs.push({ address, why: "It was there before the run" });
    } else if (branch === undefined || !there || there.includes(branch)) made.branches.push(address);
  }

  const releases = read("releases", () => listReleasesOf(gh, name)) ?? [];
  made.releases.push(...releases.map((tag) => `${ADDRESS}/releases/tag/${tag}`));

  return { made, issueTexts, faults };
}

const isMerged = (gh: Gh, pr: string) =>
  gh(["pr", "view", pr, ...IN_REPO, "--json", "state", "--jq", ".state"]).trim() === "MERGED";

/**
 * Closes the PR of a run, unless it is merged, and deletes its issues, releases and branches. Tries everything, and says
 * what stays and why.
 */
export function clearMade(gh: Gh, { prs, issues, branches, releases, notOurs }: Made) {
  const cleared: string[] = [];
  const left: NotCleared[] = [...notOurs];
  function clear(
    addresses: string[],
    kind: keyof typeof FORMS,
    act: (gh: Gh, id: string) => unknown,
    isDone: (gh: Gh, id: string) => boolean = () => false,
  ): void {
    for (const address of addresses) {
      const id = idOf(address, kind);
      try {
        if (id === undefined) throw new Error("It is not in the test repository");
        if (isDone(gh, id)) continue;
        act(gh, id);
        cleared.push(address);
      } catch (error) {
        left.push({ address, why: reasonOf(error).trim().replaceAll("\n", " ") });
      }
    }
  }
  // GitHub refuses to close a merged one.
  clear(prs, "pull", closePr, isMerged);
  clear(issues, "issues", deleteIssue);
  clear(releases, "releases/tag", deleteReleaseWithTag);
  clear(branches, "tree", deleteBranch);
  return { cleared, left };
}

/** All that stays if a run is not cleared. */
export const leaveMade = ({ prs, issues, branches, releases, notOurs }: Made, why: string): NotCleared[] => [
  ...notOurs,
  ...[...prs, ...issues, ...releases, ...branches].map((address) => ({ address, why })),
];
