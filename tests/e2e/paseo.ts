import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Settings } from "../../shared/settings";
import { stateFolderOf, worktree } from "../../dev/state-folder";

// The one that all tests share, unless they start their own.
export const SHARED = "e2e";

// Arguments for Node that run a dev/paseo.ts command against one of the test run's own Paseos.
export function devPaseo(instance: string, ...command: string[]): string[] {
  return [path.join(worktree, "dev/paseo.ts"), "--instance", instance, ...command];
}

const run = (instance: string, ...command: string[]) =>
  execFileSync(process.execPath, devPaseo(instance, ...command), { stdio: "inherit" });

export function startPaseo(instance: string, { review }: { review?: Pick<Settings["review"], "custom"> } = {}): void {
  // An interrupted run can have left its Paseo behind.
  run(instance, "down");
  run(instance, "up", "--with", "fake", "--with", "fake-claude");
  // Where Paseo keeps what the settings screen saves. Every run needs the Default row. The Implementer
  // row is one that the settings test leaves alone, because a child agent has to match it.
  const settings = path.join(stateFolderOf(instance), "paseo/plugin-settings/deliverer/settings.json");
  mkdirSync(path.dirname(settings), { recursive: true });
  const fake = { provider: "fake", model: "large", thinking: null, mode: "default" };
  const implementer = { ...fake, model: "small", mode: "auto" };
  // Claude's two reviewers need a provider of Claude's type.
  const reviewer = { isOn: review !== undefined, row: { ...fake, provider: "fake-claude", mode: "auto" } };
  const values = {
    rows: { default: fake, implementer },
    review: {
      codeReview: reviewer,
      securityReview: reviewer,
      custom: review?.custom ?? [],
    } satisfies Settings["review"],
  };
  writeFileSync(settings, JSON.stringify({ version: 1, values }));
}

// Keeps its logs beside the results of the tests.
export function stopPaseo(instance: string): void {
  const logs = path.join(worktree, "test-results", instance === SHARED ? "paseo" : `paseo-${instance}`);
  for (const log of ["keeper.log", "paseo/daemon.log"]) {
    const from = path.join(stateFolderOf(instance), log);
    if (existsSync(from)) cpSync(from, path.join(logs, path.basename(log)));
  }
  run(instance, "down");
}

export const reloadPlugin = (instance: string) => run(instance, "reload");

// The plugin stores its runs once more when it stops, so what is written to their files before that is lost.
export function whilePluginIsOff(instance: string, change: () => void): void {
  run(instance, "cli", "plugin", "disable", "deliverer");
  change();
  run(instance, "cli", "plugin", "enable", "deliverer");
}

// Paseo comes back at the same address, and the page connects again by itself. With `resume`, Paseo continues the
// agents that this cuts off.
export const restartPaseo = (instance: string, { resume }: { resume: boolean }) =>
  run(instance, "restart", ...(resume ? ["--resume"] : []));
