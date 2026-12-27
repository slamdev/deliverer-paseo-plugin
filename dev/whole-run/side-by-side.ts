import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Route } from "../../shared/stages.ts";
import { bundleSkills } from "../bundle-skills.ts";
import { worktree } from "../state-folder.ts";
import { say } from "./notes.ts";
import { waitForLongLogin } from "./renew-login.ts";
import { joinEnds, type RunEnd } from "./verdict.ts";

/**
 * Plays these routes at the same time and returns the exit code. Each has a process of its own, because a run waits for
 * GitHub without doing anything else, which would make the other one miss the moment of its restart.
 */
export async function playSideBySide(routes: Route[], options: string[]): Promise<number> {
  // Both would do these at the same time: renew the one login, and fetch the skills into the one worktree.
  await waitForLongLogin();
  bundleSkills();

  const ends = await Promise.all(routes.map((route) => playApart(route, options)));
  for (const { route, exitCode } of ends)
    say(`${route} ended with ${exitCode === null ? "a kill" : `exit code ${exitCode}`}`);
  const { exitCode, lastLine } = joinEnds(ends);
  say(lastLine);
  return exitCode;
}

async function playApart(route: Route, options: string[]): Promise<RunEnd> {
  const run = fork(path.join(worktree, "dev/whole-run.ts"), [route, ...options], { silent: true });
  showLines(run, route);
  let lastLine: string | undefined;
  run.on("message", (message) => {
    if (typeof message === "string") lastLine = message;
  });
  // Its last message can arrive after its exit, but not after the disconnect.
  await Promise.all([once(run, "close"), once(run, "disconnect")]);
  return { route, exitCode: run.exitCode, lastLine };
}

function showLines({ stdout, stderr }: ChildProcess, route: Route): void {
  for (const [from, to] of [
    [stdout, process.stdout],
    [stderr, process.stderr],
  ] as const) {
    if (from) createInterface({ input: from }).on("line", (line) => to.write(`${route.padEnd(7)}  ${line}\n`));
  }
}

/** Hands the last line of a run to the command that plays it beside another one, if there is one. */
export function handOn(lastLine: string): void {
  process.send?.(lastLine);
}

/** Has a run that is played beside another one end with the command that started both, however that ends. */
export function endWithStarter(): void {
  process.on("disconnect", () => process.exit(1));
  // The listener alone would keep this process from ending by itself.
  process.channel?.unref();
}
