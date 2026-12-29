import { stat } from "node:fs/promises";
import path from "node:path";
import { git } from "./git";

interface Kind {
  // How the refusal names it.
  form: string;
  hasForm(value: string): boolean;
  // Only for what is in the worktree: an address may need a login that the agent has and the plugin lacks.
  exists(value: string, root: string): Promise<boolean>;
}

const isAddress = (value: string) => /^https?:\/\/[^\s/]+\/\S+$/.test(value) && URL.canParse(value);

// A path has a slash or a dot, unlike a number or a sentence. "owner/repo#12" is how forges shorten an address.
function isPath(value: string): boolean {
  if (value !== value.trim() || value.includes("://") || /#\d+$/.test(value)) return false;
  return /[/.]/.test(value) && !path.isAbsolute(value) && !value.split("/").includes("..");
}

const isFile = (file: string) =>
  stat(file).then(
    (found) => found.isFile(),
    () => false,
  );

// What a report can refer to.
const KINDS = {
  // Also a spec, a briefing, a map or a ticket: whatever the tracker holds.
  issue: {
    form: "the full web address of an issue or the path of a file from the repository root",
    hasForm: (value) => isAddress(value) || isPath(value),
    exists: async (value, root) => isAddress(value) || isFile(path.join(root, value)),
  },
  pr: {
    form: "the full web address of a PR",
    hasForm: isAddress,
    exists: async () => true,
  },
  branch: {
    form: "the name of a branch",
    hasForm: (value) => /^[^\s:]+$/.test(value),
    exists: async (value, root) =>
      (await git(root, "rev-parse", "--verify", "--quiet", `refs/heads/${value}`)) !== null,
  },
} satisfies Record<string, Kind>;

export interface Reference {
  kind: keyof typeof KINDS;
  value: string;
}

// How the description of a report's field ends.
export const ISSUE = "the full web address of its issue, or the path of its file from the repository root.";
export const PR = "its full web address.";

// None for a field that a report leaves out.
const reference =
  (kind: Reference["kind"]) =>
  (value: string | undefined): Reference[] =>
    value === undefined ? [] : [{ kind, value }];

export const issue = reference("issue");
export const pr = reference("pr");
export const branch = reference("branch");

// How trackers end the address of an issue: GitHub, GitLab with or without "/-" and also with "work_items", Bitbucket and
// Linear with the title behind it, Jira with "browse". None of them minds upper and lower case.
const ISSUE_PATH = /^(.*?)(?:\/-)?\/(?:issues?|work_items|browse)\/((?:[a-z]\w*-)?\d+)(?:\/[^/]*)?\/?$/;

// The same for every spelling of the reference of one issue. Only to compare with: it need not lead anywhere.
export function issueKey(value: string): string {
  if (!isAddress(value)) return path.posix.normalize(value);
  const { origin, pathname, search, hash } = new URL(value);
  const [, place, id] = ISSUE_PATH.exec(pathname.toLowerCase()) ?? [];
  if (id) return `${origin}${place}/issues/${id}`;
  // Other trackers can name the issue in what follows the path.
  return origin + (search || hash ? pathname : pathname.replace(/\/$/, "")) + search + hash;
}

// The first thing that is wrong with one of them, in words that an agent can act on.
export async function findFault(references: Reference[], root: string): Promise<string | null> {
  for (const { kind, value } of references) {
    const { form, hasForm, exists }: Kind = KINDS[kind];
    if (!hasForm(value)) return `"${value}" is not ${form}.`;
    if (!(await exists(value, root))) return `${value} does not exist in this worktree.`;
  }
  return null;
}
