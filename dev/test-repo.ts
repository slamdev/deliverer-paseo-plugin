// Clears the private repository that whole runs with a real Claude are tried on: `node dev/test-repo.ts clear`.
import { execFileSync } from "node:child_process";

// No option changes it, so that this can never clear another repository.
export const REPO = "slamdev/deliverer-paseo-plugin-test";
const HOST = "github.com";

export type Gh = (args: string[]) => string;

// A gh that hangs would keep a whole run from deleting its throwaway, which holds the lent logins.
const GH_TIMEOUT_MS = 120_000;

export const runGh: Gh = (args) =>
  execFileSync("gh", args, { encoding: "utf8", timeout: GH_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });

const API = ["api", "--hostname", HOST];
export const IN_REPO = ["--repo", `${HOST}/${REPO}`];

export const readCommitOfMain = (gh: Gh) =>
  gh([...API, `repos/${REPO}/git/ref/heads/main`, "--jq", ".object.sha"]).trim();

export const readLines = (gh: Gh, args: string[]) => gh(args).split("\n").filter(Boolean);

export const listBranches = (gh: Gh) =>
  readLines(gh, [...API, "--paginate", `repos/${REPO}/git/matching-refs/heads/`, "--jq", ".[].ref"]).map((ref) =>
    ref.slice("refs/heads/".length),
  );

// Their web addresses, because one can be in another repository.
export const listSubIssues = (gh: Gh, issue: string) =>
  readLines(gh, [...API, "--paginate", `repos/${REPO}/issues/${issue}/sub_issues`, "--jq", ".[].html_url"]);

export const readPr = <Content>(gh: Gh, address: string, fields: (keyof Content & string)[]) =>
  JSON.parse(gh(["pr", "view", address, "--json", fields.join()])) as Content;

// GitHub has no way to delete a pull request.
export const closePr = (gh: Gh, pr: string) => gh(["pr", "close", pr, ...IN_REPO]);

export const deleteIssue = (gh: Gh, issue: string) => gh(["issue", "delete", issue, ...IN_REPO, "--yes"]);

export function deleteBranch(gh: Gh, branch: string) {
  if (branch === "main") throw new Error("main is never deleted");
  const address = branch.split("/").map(encodeURIComponent).join("/");
  gh([...API, "--method", "DELETE", `repos/${REPO}/git/refs/heads/${address}`]);
}

export function clearTestRepo(gh: Gh) {
  const all = ["--limit", "1000", "--json", "number", "--jq", ".[].number"];

  const prs = readLines(gh, ["pr", "list", ...IN_REPO, "--state", "open", ...all]);
  for (const pr of prs) closePr(gh, pr);

  const issues = readLines(gh, ["issue", "list", ...IN_REPO, "--state", "all", ...all]);
  for (const issue of issues) deleteIssue(gh, issue);

  const branches = listBranches(gh).filter((branch) => branch !== "main");
  for (const branch of branches) deleteBranch(gh, branch);

  return { issues: issues.length, prs: prs.length, branches: branches.length };
}

if (import.meta.main) {
  if (process.argv.slice(2).join(" ") !== "clear") {
    console.error("node dev/test-repo.ts clear");
    process.exit(1);
  }
  const { issues, prs, branches } = clearTestRepo(runGh);
  console.log(`${REPO}: deleted ${issues} issues and ${branches} branches, closed ${prs} pull requests`);
}
