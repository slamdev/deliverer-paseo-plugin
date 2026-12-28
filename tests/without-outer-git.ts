import { execFileSync } from "node:child_process";

// `git rebase --exec` and `git bisect run` export `GIT_DIR` in a linked worktree. It wins over `git -C`, so the tests'
// Git commands would change the developer's repository instead of their own.
for (const name of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) {
  if (name) delete process.env[name];
}
