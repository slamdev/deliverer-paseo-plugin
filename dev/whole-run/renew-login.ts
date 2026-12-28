import { execFile, spawn } from "node:child_process";
import { tmpdir, userInfo } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { bareEnv, NOTHING_ELSE } from "../bare-claude.ts";
import { readClaudeLogin } from "../claude-login.ts";
import { say } from "./notes.ts";

const MINUTE = 60_000;
// An agent keeps the access token that it started with, so the token has to outlast the longest run.
const LONG_ENOUGH = 70 * MINUTE;
// Claude Code renews its login only in the last 5 minutes, and only when it is used.
const RENEWABLE = 4 * MINUTE;
const MOST_CALLS = 3;
// `gh` renews its login in the last 10 minutes, and only when it is used outside the throwaway.
const GITHUB_LOGIN_MS = 5 * MINUTE;

/** Returns once the Claude login outlasts a run. If it doesn't, has Claude Code renew it as soon as that is possible. */
export async function waitForLongLogin(): Promise<void> {
  let calls = 0;
  let saidAt = 0;
  for (;;) {
    const left = readClaudeLogin().expiresAt - Date.now();
    if (left >= LONG_ENOUGH) return;
    if (left <= RENEWABLE) {
      if (calls === MOST_CALLS) throw new Error(`Claude Code was used ${calls} times and didn't renew its login`);
      calls += 1;
      say("Using Claude Code once, so that it renews its login");
      await useClaude();
      if (readClaudeLogin().expiresAt - Date.now() >= LONG_ENOUGH) return;
    } else if (Date.now() - saidAt >= 5 * MINUTE) {
      saidAt = Date.now();
      const minutes = (time: number) => Math.ceil(time / MINUTE);
      say(
        `The Claude login ends in ${minutes(left)} minutes, too soon. It can be renewed in ${minutes(left - RENEWABLE)}`,
      );
    }
    await sleep(10_000);
  }
}

/** Keeps the GitHub login that a throwaway was lent from expiring, until the returned function is called. */
export function keepGitHubLogin(): () => void {
  const timer = setInterval(() => {
    // Without a time limit and out of reach of Ctrl+C, because a renewal that is killed halfway loses the login everywhere.
    const child = spawn("gh", ["auth", "token"], { stdio: "ignore", detached: true });
    child.on("error", (error) => say(`gh could not be started: ${error.message}`));
    child.on("exit", (code) => {
      if (code !== 0) say("gh could not renew the GitHub login");
    });
  }, GITHUB_LOGIN_MS);
  return () => clearInterval(timer);
}

function useClaude(): Promise<void> {
  const env = { ...bareEnv(userInfo().homedir), DISABLE_AUTOUPDATER: "1" };
  return new Promise((resolve) => {
    const args = ["-p", "Say ok", "--model", "claude-haiku-5-5", ...NOTHING_ELSE];
    const child = execFile("claude", args, { cwd: tmpdir(), env, timeout: 2 * MINUTE }, (error, stdout) => {
      // Whether it renewed the login shows in the login itself.
      if (error) say(`Claude Code failed: ${stdout.trim() || error.message}`);
      resolve();
    });
    child.stdin?.end();
  });
}
