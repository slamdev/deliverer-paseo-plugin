#!/usr/bin/env node
// Stands in for `gh` in a throwaway Paseo and runs the real one with the GitHub login of the user who runs it.
import { spawnSync } from "node:child_process";
import { userInfo } from "node:os";
import path from "node:path";

// Without the folder this was started from, where `gh` is this file again.
const PATH = (process.env.PATH ?? "")
  .split(path.delimiter)
  .filter((folder) => folder !== path.dirname(process.argv[1] ?? ""))
  .join(path.delimiter);

function readAccessToken(): string {
  // Not renewed here: that uses up the refresh token, and an agent's command that is killed halfway would lose the
  // login everywhere.
  const { status, stdout } = spawnSync("gh", ["auth", "token", "--hostname", "github.com", "--no-refresh"], {
    // HOME is the throwaway's own here.
    env: { PATH, HOME: userInfo().homedir },
    encoding: "utf8",
  });
  const token = stdout?.trim();
  if (status !== 0 || !token) throw new Error("No GitHub login to lend. Log in with gh outside the throwaway");
  return token;
}

function startGh(accessToken: string): void {
  try {
    process.execve?.("/usr/bin/env", ["env", "gh", ...process.argv.slice(2)], {
      ...process.env,
      PATH,
      GH_TOKEN: accessToken,
    });
  } catch {
    // Without the original error, which can quote the environment, access token included.
    throw new Error("Cannot start gh");
  }
}

try {
  startGh(readAccessToken());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
