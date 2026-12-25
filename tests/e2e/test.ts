import { execFile } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { test as base, type Page } from "@playwright/test";
import { devPaseo, state, worktree } from "./paseo";

const run = promisify(execFile);

interface Workspace {
  id: string;
  title: string;
  path: string;
}

async function cli<Result>(...args: string[]): Promise<Result> {
  const { stdout } = await run(process.execPath, devPaseo("cli", ...args, "--json"));
  return JSON.parse(stdout) as Result;
}

// Runs the fake agent in the workspace until its turn ends, and returns what it said.
export async function runFakeAgent(workspace: Workspace, prompt: string, ...options: string[]): Promise<string> {
  const target = ["--provider", "fake", "--workspace", workspace.id];
  const { agentId, status } = await cli<{ agentId: string; status: string }>("run", ...target, ...options, prompt);
  const { items } = await cli<{ items: { type: string; text?: string }[] }>("logs", agentId);
  const said = items.filter(({ type }) => type === "assistant_message").map(({ text }) => text?.trim());
  if (status !== "completed") throw new Error(`The fake agent ended as "${status}": ${said.join("\n")}`);
  return said.join("\n");
}

function readJson<Content>(file: string): Content {
  return JSON.parse(readFileSync(file, "utf8")) as Content;
}

// Resolves once the browser has run the plugin's client part, which nothing on the page tells.
async function clientPartRan(page: Page): Promise<{ ran: Promise<void> }> {
  const { id } = readJson<{ id: string }>(path.join(worktree, "paseo-plugin.json"));
  const debug = await page.context().newCDPSession(page);
  const ran = new Promise<void>((resolve) => {
    debug.on("Debugger.scriptParsed", ({ url }) => {
      if (url.startsWith("paseo-plugin://") && url.includes(`/${id}/`)) resolve();
    });
  });
  await debug.send("Debugger.enable");
  return { ran: ran.then(() => debug.detach()) };
}

export const test = base.extend<{ workspace: Workspace }>({
  // A workspace of the test's own, in an empty Git repository.
  // oxlint-disable-next-line no-empty-pattern -- Playwright insists on a destructured first argument.
  workspace: async ({}, use, testInfo) => {
    // The folder of the test's results has a name that no other test of the run shares.
    const title = path.basename(testInfo.outputDir);
    const folder = path.join(state, "projects", title);
    mkdirSync(folder, { recursive: true });
    // Without a repository of its own, Paseo takes the folder for a part of the worktree around it.
    await run("git", ["init", folder]);
    const target = ["--isolation", "local", "--path", folder];
    const created = await cli<{ workspaceId: string }>("workspace", "create", ...target, "--title", title);
    await use({ id: created.workspaceId, title, path: folder });
  },

  // Opened in the test's workspace, with the plugin allowed and its client part run.
  page: async ({ page, workspace }, use) => {
    const { ran } = await clientPartRan(page);
    await page.goto(readJson<{ url: string }>(path.join(state, "instance.json")).url);
    const dialog = page.getByRole("dialog").filter({ hasText: "Allow plugin in this app?" });
    await Promise.race([ran, dialog.getByRole("button", { name: "Allow", exact: true }).click()]);
    await ran;
    // A new browser profile does not follow a workspace's address, so this goes through the sidebar.
    await page.getByRole("button", { name: workspace.title, exact: true }).click();
    await page.waitForURL(`**/workspace/${workspace.id}`);
    await use(page);
  },
});

export { expect } from "@playwright/test";
