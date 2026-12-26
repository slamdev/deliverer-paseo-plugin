import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { test as base, type Locator, type Page } from "@playwright/test";
import type { Script } from "../../dev/fake-script";
import { devPaseo, SHARED, startPaseo, stateOf, stopPaseo, worktree } from "./paseo";

const run = promisify(execFile);

interface Workspace {
  id: string;
  title: string;
  path: string;
}

export async function cliOf<Result>(instance: string, ...args: string[]): Promise<Result> {
  const { stdout } = await run(process.execPath, devPaseo(instance, "cli", ...args, "--json"));
  return JSON.parse(stdout) as Result;
}

export const cli = async <Result>(...args: string[]) => cliOf<Result>(SHARED, ...args);

export async function startFakeAgent(workspace: Workspace, prompt: string, ...options: string[]) {
  const target = ["--provider", "fake", "--workspace", workspace.id];
  return cli<{ agentId: string; status: string }>("run", ...target, ...options, prompt);
}

export async function whatAgentSaid(agentId: string): Promise<string> {
  const { items } = await cli<{ items: { type: string; text?: string }[] }>("logs", agentId);
  const said = items.filter(({ type }) => type === "assistant_message").map(({ text }) => text?.trim());
  return said.join("\n");
}

export async function runFakeAgent(workspace: Workspace, prompt: string, ...options: string[]): Promise<string> {
  const { agentId, status } = await startFakeAgent(workspace, prompt, ...options);
  const said = await whatAgentSaid(agentId);
  if (status !== "completed") throw new Error(`The fake agent ended as "${status}": ${said}`);
  return said;
}

function writeForFakeAgents(workspace: Workspace, name: string, content: string): void {
  const file = path.join(workspace.path, ".git/fake-agent", name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

// How the message begins that the plugin sends an agent whose turn ended without a question round and without a report.
export const REMINDER = "Your turn ended without a question and without a report.";

// Every fake agent in the workspace's project follows it, from its next prompt on.
export function writeScript(workspace: Workspace, script: Script): void {
  writeForFakeAgents(workspace, "script.json", JSON.stringify(script));
}

// Ends every `wait` step of this name in the workspace's project, also one that an agent reaches later.
export function goOn(workspace: Workspace, name: string): void {
  writeForFakeAgents(workspace, `go/${name}`, "");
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

export const test = base.extend<{ workspace: Workspace; runTab: Locator }, { instance: string }>({
  // Which Paseo the test uses.
  instance: [SHARED, { option: true, scope: "worker" }],

  // A workspace of the test's own, in an empty Git repository on the branch `work`, because a run needs one that isn't
  // the default branch.
  workspace: async ({ instance }, use, testInfo) => {
    // The folder of the test's results has a name that no other test of the run shares.
    const title = path.basename(testInfo.outputDir);
    const folder = path.join(stateOf(instance), "projects", title);
    mkdirSync(folder, { recursive: true });
    // Without a repository of its own, Paseo takes the folder for a part of the worktree around it.
    await run("git", ["init", "--initial-branch", "work", folder]);
    // The throwaway's home has no identity, and a script commits.
    await run("git", ["-C", folder, "config", "user.name", "Fake agent"]);
    await run("git", ["-C", folder, "config", "user.email", "fake-agent@example.com"]);
    const target = ["--isolation", "local", "--path", folder];
    const created = await cliOf<{ workspaceId: string }>(instance, "workspace", "create", ...target, "--title", title);
    await use({ id: created.workspaceId, title, path: folder });
  },

  // Opened in the test's workspace, with the plugin allowed and its client part run.
  page: async ({ page, workspace, instance }, use) => {
    const { ran } = await clientPartRan(page);
    await page.goto(readJson<{ url: string }>(path.join(stateOf(instance), "instance.json")).url);
    const dialog = page.getByRole("dialog").filter({ hasText: "Allow plugin in this app?" });
    await Promise.race([ran, dialog.getByRole("button", { name: "Allow", exact: true }).click()]);
    await ran;
    // A new browser profile does not follow a workspace's address, so this goes through the sidebar.
    await page.getByRole("button", { name: workspace.title, exact: true }).click();
    await page.waitForURL(`**/workspace/${workspace.id}`);
    // A mouse that rests on the sidebar opens a card, which can cover what the test wants to press.
    await page.mouse.move(640, 0);
    await use(page);
  },

  // Paseo's own name for the place of a plugin's panel. The sidebar around it shows the workspaces of all tests, with
  // labels such as "…, Ready to review", so a search of the whole page finds more the more tests have run.
  runTab: async ({ page }, use) => use(page.getByTestId("plugin-panel-safe-area")),
});

// The same with a Paseo of their own for the tests of one file. `name` is one that no other file has.
export function testWithOwnPaseo(name: string): typeof test {
  return test.extend<object, { ownPaseo: void }>({
    // Repeated tests can run at the same time.
    // oxlint-disable-next-line no-empty-pattern -- Playwright insists on a destructured first argument.
    instance: [async ({}, use, { parallelIndex }) => use(`${SHARED}-${name}-${parallelIndex}`), { scope: "worker" }],
    ownPaseo: [
      async ({ instance }, use) => {
        startPaseo(instance);
        await use();
        stopPaseo(instance);
      },
      { scope: "worker", auto: true },
    ],
  });
}

export { expect } from "@playwright/test";
