import { currentBranch, git } from "./git";
import type { KnownBranch } from "./run-store";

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
  /^$|^(checkout|reset|Branch): |: Fast-forward$|^(pull|rebase).*(\((start|finish|abort)\)|finished: )/;

// Oldest first.
async function readLog(directory: string, revision: "HEAD" | "--branches"): Promise<Entry[]> {
  const format = "--format=%gD%x00%H%x00%gs";
  const log = await git(directory, "log", "--walk-reflogs", "--no-show-signature", "--date=unix", format, revision);
  const entries = (log ?? "").split("\n").flatMap((line): Entry[] => {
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
  for (const { ref, time, commit, subject } of log) {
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

// When a worktree was created, in seconds.
export const worktreeBegan = async (root: string) => (await readLog(root, "HEAD"))[0]?.time;

// The branches that work done in a worktree can be on: the one that is checked out, those created for it or in it, and
// each one that holds a commit made in it and not in `into`. A branch that was only looked at doesn't count.
export async function branchesSeenIn(
  root: string,
  branches: Branches,
  { isMade, since, into }: { isMade: boolean; since: number; into: string | null },
): Promise<KnownBranch[]> {
  const [whole, current] = await Promise.all([readLog(root, "HEAD"), currentBranch(root)]);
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
  if (current && branches.has(current)) found.add(current);
  const made = [...new Set(log.filter(({ subject }) => !MAKES_NOTHING.test(subject)).map(({ commit }) => commit))];
  for (const name of await holdersOf(root, made, into)) if (branches.has(name)) found.add(name);
  return [...found].map((name) => ({ name, created: branches.get(name)?.created ?? null, isOwn: own.has(name) }));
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
    all.set(name, { ...before, ...branch, name, created, isOwn: branch.isOwn || (before?.isOwn ?? false) });
  }
  return [...all.values()];
}
