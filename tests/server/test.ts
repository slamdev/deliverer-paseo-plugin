import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test as base, expect, vi } from "vitest";
import { triedSkills, withoutFrontmatter } from "../../server/skills";
import type { CustomReviewer, Settings, SettingsRow } from "../../shared/settings";
import type { Agent } from "./stand-in/agents";
import { Paseo } from "./stand-in/paseo";

export const fake: SettingsRow = { provider: "fake", model: "large", thinking: null, mode: "auto" };
// Of Claude's type, which Claude's two reviewers need.
export const claude: SettingsRow = { ...fake, provider: "claude-work" };

/** Review's part of the settings with both of Claude's reviewers on, each with this row. */
export const bothOn = (row: SettingsRow = claude): Settings["review"] => ({
  codeReview: { isOn: true, row },
  securityReview: { isOn: true, row },
  custom: [],
});

/** The same with both off, which keeps their rows. */
export const bothOff = (row: SettingsRow = claude): Settings["review"] => ({
  codeReview: { isOn: false, row },
  securityReview: { isOn: false, row },
  custom: [],
});

/** A custom reviewer that is on, for the list `custom` in Review's part of the settings. */
export const customReviewer = (part: Partial<CustomReviewer> = {}): CustomReviewer => ({
  id: part.name ?? "performance",
  isOn: true,
  name: "Performance",
  prompt: "Look for code that gets slow with many readers.",
  row: { ...fake, model: "small" },
  ...part,
});

// Without `review`, as a version without Review has stored them.
export function settings(rows: Partial<Settings["rows"]>, review?: Partial<Settings["review"]>): unknown {
  return { rows, ...(review && { review }) };
}

/** What an agent hears of its child agents that a continued run brings back. */
export const agentsContinue = (...children: Agent[]) =>
  [
    "These of your agents were stopped with you and are continuing too:",
    children.map(({ id, created }) => `- ${created.title}: \`${id}\``).join("\n"),
    "Wait for them instead of starting new ones for the same work. Call `subscribe_agent` for each of them first, because Paseo may no longer wake you when it is done.",
  ].join("\n\n");

export function git(folder: string, ...args: string[]): string {
  return execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" });
}

export function write(folder: string, file: string): void {
  mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
  writeFileSync(path.join(folder, file), "Written by an agent\n");
}

export function commit(folder: string, ...files: string[]): void {
  for (const file of files) write(folder, file);
  git(folder, "add", ".");
  git(folder, "commit", "--quiet", "--message", `Add ${files.join(", ")}`);
}

function makeRepository(folder: string): void {
  mkdirSync(folder, { recursive: true });
  git(folder, "init", "--quiet", "--initial-branch", "newsletter");
  git(folder, "config", "user.name", "Test");
  git(folder, "config", "user.email", "test@example.com");
  git(folder, "commit", "--quiet", "--allow-empty", "--message", "Start");
}

export const test = base.extend<{
  paseo: Paseo;
  workspaceId: string;
  // For what the plugin does later than a test can wait for. Lets that time go by, and from the first call on sets the
  // timers and the date by this clock.
  pass: (seconds: number) => Promise<void>;
}>({
  // oxlint-disable-next-line no-empty-pattern -- Vitest insists on a destructured first argument.
  pass: async ({}, use) => {
    try {
      await use(async (seconds) => {
        // Again, it would forget the timers that are set.
        const toFake = ["setTimeout", "clearTimeout", "Date"] as const;
        if (!vi.isFakeTimers()) vi.useFakeTimers({ toFake: [...toFake], shouldAdvanceTime: true });
        // The hooks reach the plugin a moment later.
        await new Promise(setImmediate);
        await vi.advanceTimersByTimeAsync(seconds * 1000);
      });
    } finally {
      vi.useRealTimers();
    }
  },
  // Runs the plugin, with the Default row set.
  // oxlint-disable-next-line no-empty-pattern -- Vitest insists on a destructured first argument.
  paseo: async ({}, use) => {
    const folder = mkdtempSync(path.join(tmpdir(), "stand-in-"));
    try {
      const dataDir = path.join(folder, "data");
      mkdirSync(dataDir);
      const paseo = new Paseo(dataDir);
      paseo.settings = settings({ default: fake });
      const directory = path.join(folder, "project");
      makeRepository(directory);
      paseo.workspaces.push({ id: "wks_1", directory });
      await paseo.startPlugin();
      await use(paseo);
      await paseo.stopPlugin();
      expect(paseo.hookErrors, "errors that hooks threw").toEqual([]);
    } finally {
      // A Git command of the plugin can outlive it for a moment, and still write there.
      rmSync(folder, { recursive: true, maxRetries: 10, retryDelay: 50 });
    }
  },
  // A workspace on the branch `newsletter` of a Git repository.
  workspaceId: async ({ paseo }, use) => use(paseo.workspaces[0]?.id ?? ""),
});

export { expect };

// All that a stored prompt holds of an agent's first prompt. Which skill stands before it is up to a unit test.
export function suffixOf({ created: { prompt = "" } }: Agent): string {
  const start = prompt.indexOf("# This run\n\nYou are one stage of an automatic run.");
  // Otherwise `-u` would store the wrong part.
  expect(start, "where the handoff suffix begins").not.toBe(-1);
  const skills = Object.values(triedSkills.skills).map((files) => withoutFrontmatter(files["SKILL.md"] ?? ""));
  const mayPrecede = ["", ...skills.map((text) => `${text}\n\n---\n\n`)];
  expect(mayPrecede.includes(prompt.slice(0, start)), "only a whole skill precedes the handoff suffix").toBe(true);
  return prompt.slice(start);
}

// For the tests that compare with a stored prompt and don't write it.
export function storedPrompt(name: string): string {
  return readFileSync(path.join(import.meta.dirname, `prompts/${name}.txt`), "utf8");
}
