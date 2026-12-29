import { currentBranch, git } from "./git";
import type { KnownBranch, StoredRun } from "./run-store";

interface Branch {
  created: string | null;
  bornAt: number;
  // The names it had before.
  renamedFrom: Set<string>;
}

interface Entry {
  ref: string;
  time: number;
  commit: string;
  subject: string;
}

// Git writes the start of a branch and the switch to it one right after the other.
const SAME_MOMENT = 2;

const BEGINS = /^branch: Created from |^commit \(initial\)|: storing head$/;

// What moves HEAD to a commit that was there already.
const MAKES_NOTHING =
  /^$|^(checkout|clone|reset|Branch): |: Fast-forward$|^(pull|rebase).*(\((start|finish|abort)\)|finished: )/;

// What a rebase makes of commits that were there before.
const REBASES = /^rebase|^pull.*\([a-z]+\): /;

// Oldest first. `null` where Git cannot read it, as for HEAD on a branch without a commit.
async function readLog(directory: string, revision: "HEAD" | "--branches"): Promise<Entry[] | null> {
  const format = "--format=%gD%x00%H%x00%gs";
  const log = await git(directory, "log", "--walk-reflogs", "--no-show-signature", "--date=unix", format, revision);
  if (log === null) return null;
  const entries = log.split("\n").flatMap((line): Entry[] => {
    const [selector = "", commit = "", subject = ""] = line.split("\0");
    const [, ref, time] = /^(.*)@\{(\d+)\}$/.exec(selector) ?? [];
    return ref ? [{ ref, time: Number(time), commit, subject }] : [];
  });
  return entries.reverse();
}

export type Branches = ReadonlyMap<string, Branch>;

export async function readBranches(directory: string): Promise<Branches> {
  const [names, log] = await Promise.all([
    git(directory, "for-each-ref", "--format=%(refname)", "refs/heads"),
    readLog(directory, "--branches"),
  ]);
  if (names === null) throw new Error(`Git cannot list the branches of ${directory}`);
  const branches = new Map<string, Branch>();
  for (const name of names.split("\n").filter(Boolean)) {
    branches.set(name.slice("refs/heads/".length), { created: null, bornAt: 0, renamedFrom: new Set() });
  }
  const begun = new Set<string>();
  for (const { ref, time, commit, subject } of log ?? []) {
    const branch = branches.get(ref);
    if (!branch) continue;
    // Git drops old entries, and then the oldest one says nothing about the start.
    if (!begun.has(ref) && BEGINS.test(subject)) Object.assign(branch, { created: `${commit} ${time}`, bornAt: time });
    begun.add(ref);
    const [, from] = /^Branch: renamed refs\/heads\/(\S+) to /.exec(subject) ?? [];
    if (from) branch.renamedFrom.add(from);
  }
  return branches;
}

// The name that a branch has now, or `null` if it is gone.
export function currentNameOf(branches: Branches, { name, created }: Pick<KnownBranch, "name" | "created">) {
  const same = branches.get(name);
  if (same && (created === null || same.created === null || same.created === created)) return name;
  if (created === null) return null;
  for (const [other, branch] of branches) {
    if (branch.created === created && branch.renamedFrom.has(name)) return other;
  }
  return null;
}

// The same for the run's own branch. Until the first report that is the one it started on.
export function currentRunBranch(branches: Branches, { branch, startedOn, branchCreated }: StoredRun): string | null {
  const name = branch ?? startedOn;
  return name === undefined ? null : currentNameOf(branches, { name, created: branchCreated ?? null });
}

// When a worktree was created, in seconds.
export const worktreeBegan = async (root: string) => (await readLog(root, "HEAD"))?.[0]?.time;

// The branches that work done in a worktree can be on: each one that holds a commit made in it and not in `into`, which
// has work. In one that was made for a workspace also the one that is checked out, and those created for it or in it,
// because they may have to be deleted. A branch that was only looked at doesn't count.
export async function branchesSeenIn(
  root: string,
  branches: Branches,
  { isMade, since, into }: { isMade: boolean; since: number; into: string | null },
): Promise<KnownBranch[]> {
  const [whole, current] = await Promise.all([readLog(root, "HEAD").then((all) => all ?? []), currentBranch(root)]);
  // In a folder that was there before, the rest is not the child agent's.
  const log = isMade ? whole : whole.filter(({ time }) => time >= since);

  const own = new Set<string>();
  // A branch that began at the moment it was switched to was created by that.
  const arrive = (name: string, time: number) => {
    for (const [now, { created, bornAt, renamedFrom }] of branches) {
      const isSame = now === name || renamedFrom.has(name);
      if (isSame && created !== null && Math.abs(bornAt - time) <= SAME_MOMENT) own.add(now);
    }
  };
  if (isMade) {
    const left = log.map(({ subject }) =>
      /^(?:checkout: moving from |Branch: renamed refs\/heads\/)(\S+) to /.exec(subject),
    );
    const first = left.find(Boolean)?.[1] ?? current;
    if (first && log[0]) arrive(first, log[0].time);
    for (const { subject, time } of log) {
      const [, to] = /^checkout: moving from \S+ to (\S+)$/.exec(subject) ?? [];
      if (to) arrive(to, time);
    }
  }

  const found = new Set(own);
  if (isMade && current && branches.has(current)) found.add(current);
  const made = [...new Set(log.filter(({ subject }) => !MAKES_NOTHING.test(subject)).map(({ commit }) => commit))];
  const holders = new Set((await holdersOf(root, made, into)).filter((name) => branches.has(name)));
  return [...new Set([...found, ...holders])].map((name) => ({
    name,
    created: branches.get(name)?.created ?? null,
    isOwn: own.has(name),
    hasWork: holders.has(name),
  }));
}

// The last ones of the commits made in a worktree that would be lost with its reflog, because no branch, tag or remote
// has them. What was on a branch once and was replaced there, for example by an amend or a rebase, was meant to go.
// `kept` says otherwise what stays, for a clone whose own branches go with it.
export async function findLostCommits(
  root: string,
  kept: string[] = ["--branches", "--remotes", "--tags"],
): Promise<string[]> {
  const [log, branchLog] = await Promise.all([readLog(root, "HEAD"), readLog(root, "--branches")]);
  if (!log || !branchLog) throw new Error("Git cannot tell which commits were made in it.");
  const made = new Set<string>();
  const lost = new Set<string>();
  log.forEach(({ commit, subject }, index) => {
    if (!MAKES_NOTHING.test(subject)) {
      made.add(commit);
      if (!REBASES.test(subject)) lost.add(commit);
      if (subject.startsWith("commit (amend)")) lost.delete(log[index - 1]?.commit ?? "");
    }
    // Where the agent was without a branch when it went on elsewhere, however it got there.
    const [, left = ""] = /^checkout: moving from ([0-9a-f]{40,}) to /.exec(subject) ?? [];
    if (made.has(left)) lost.add(left);
  });
  if (lost.size === 0) return [];
  const since = (log[0]?.time ?? 0) - SAME_MOMENT;
  const replaced = new Set(branchLog.filter(({ time }) => time >= since).map(({ commit }) => commit));
  const list = await git(root, "rev-list", ...lost, "--not", ...kept, ...replaced);
  if (list === null) throw new Error("Git cannot tell which commits of it are on no branch.");
  const missing = list.split("\n").filter((commit) => lost.has(commit));
  if (missing.length < 2) return missing;
  const last = await git(root, "merge-base", "--independent", ...missing);
  return last === null ? missing : last.split("\n");
}

// The branches that hold one of these commits, without the commits that are in `into`.
async function holdersOf(root: string, commits: string[], into: string | null): Promise<string[]> {
  if (commits.length === 0) return [];
  const list = into === null ? null : await git(root, "rev-list", ...commits, "--not", `refs/heads/${into}`);
  const missing = new Set(list?.split("\n"));
  const wanted = list === null ? commits : commits.filter((commit) => missing.has(commit));
  if (wanted.length === 0) return [];
  const contains = wanted.map((commit) => `--contains=${commit}`);
  const holders = await git(root, "for-each-ref", "--format=%(refname)", ...contains, "refs/heads");
  return (holders ?? "")
    .split("\n")
    .filter(Boolean)
    .map((ref) => ref.slice("refs/heads/".length));
}

// Adds branches that were seen just now to those that were known.
export function mergeBranches(branches: Branches, known: KnownBranch[], seen: KnownBranch[]): KnownBranch[] {
  const all = new Map<string, KnownBranch>();
  for (const branch of [...known, ...seen]) {
    const name = currentNameOf(branches, branch) ?? branch.name;
    const last = all.get(name);
    const isAnother = last?.created && branch.created && last.created !== branch.created;
    const before = isAnother ? undefined : last;
    // Git can have dropped since how it began.
    const created = branch.created ?? before?.created ?? null;
    const isOwn = branch.isOwn || (before?.isOwn ?? false);
    const hasWork = branch.hasWork || (before?.hasWork ?? false);
    all.set(name, { ...before, ...branch, name, created, isOwn, hasWork });
  }
  return [...all.values()];
}
