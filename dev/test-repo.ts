// Clears the private repository that whole runs with a real Claude are tried on: `node dev/test-repo.ts clear`.
import { execFileSync } from "node:child_process";

// No option changes it, so that this can never clear another repository.
export const REPO = "slamdev/deliverer-paseo-plugin-test";
const HOST = "github.com";

type Gh = (args: string[]) => string;

export const runGh: Gh = (args) => execFileSync("gh", args, { encoding: "utf8" });

export const readCommitOfMain = (gh: Gh) =>
  gh(["api", "--hostname", HOST, `repos/${REPO}/git/ref/heads/main`, "--jq", ".object.sha"]).trim();

export function clearTestRepo(gh: Gh) {
  const list = (args: string[]) => gh(args).split("\n").filter(Boolean);
  const repo = ["--repo", `${HOST}/${REPO}`];
  const all = ["--limit", "1000", "--json", "number", "--jq", ".[].number"];
  const api = ["api", "--hostname", HOST];

  // GitHub has no way to delete a pull request.
  const prs = list(["pr", "list", ...repo, "--state", "open", ...all]);
  for (const pr of prs) gh(["pr", "close", pr, ...repo]);

  const issues = list(["issue", "list", ...repo, "--state", "all", ...all]);
  for (const issue of issues) gh(["issue", "delete", issue, ...repo, "--yes"]);

  const refs = list([...api, "--paginate", `repos/${REPO}/git/matching-refs/heads/`, "--jq", ".[].ref"]);
  const branches = refs.map((ref) => ref.slice("refs/heads/".length)).filter((branch) => branch !== "main");
  for (const branch of branches) {
    const address = branch.split("/").map(encodeURIComponent).join("/");
    gh([...api, "--method", "DELETE", `repos/${REPO}/git/refs/heads/${address}`]);
  }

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
