import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { allRunsSubscription, continueRunRpc, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import type { Paseo } from "./stand-in/paseo";
import { expect, git, test, write } from "./test";

const work = "Visitors leave their address to get the newsletter";
const report = { briefing: "https://github.com/slamdev/newsletter/issues/7" };
const question = { title: "By mail?", body: "Decide this", recommended: "Yes" };
const REFUSED = "Not stored: the plugin cannot read this run at the moment. End your turn.";

const start = (paseo: Paseo, workspaceId: string) => paseo.plugin.call(startRunRpc, { workspaceId, work });

const fileOf = (paseo: Paseo, workspaceId: string) => path.join(paseo.dataDir, "runs", `${workspaceId}.json`);

// Everything that is in the folder of the runs.
function stored(paseo: Paseo): Record<string, string> {
  const folder = path.join(paseo.dataDir, "runs");
  return Object.fromEntries(readdirSync(folder).map((name) => [name, readFileSync(path.join(folder, name), "utf8")]));
}

// Puts this into the run's file while the plugin is not running.
async function replaceFile(paseo: Paseo, workspaceId: string, edit: (text: string) => string): Promise<void> {
  await paseo.stopPlugin();
  const file = fileOf(paseo, workspaceId);
  writeFileSync(file, edit(readFileSync(file, "utf8")));
  await paseo.reloadPlugin();
}

const hookWorkspace = { projectId: "project-1", cwd: "", name: null, archivedAt: null, untrusted: false, metadata: {} };

const inNewerFormat = () => JSON.stringify({ format: 2, phases: ["Refine"] });

const cases: { name: string; edit: (text: string) => string; title: string; detail: string | RegExp }[] = [
  {
    name: "a newer format",
    edit: inNewerFormat,
    title: "A newer version of the plugin stored this run",
    detail: "It has format 2, and this version reads format 1. Update the plugin, and the run is there again.",
  },
  {
    name: "half a file",
    edit: (text: string) => text.slice(0, 100),
    title: "The file of this run is damaged",
    detail: /JSON.*wks_1\.json, put it back/s,
  },
  {
    name: "a file with something missing",
    edit: (text: string) => text.replace(/"work": .*,/, ""),
    title: "The file of this run is damaged",
    detail: /^work: Invalid.*wks_1\.json, put it back/s,
  },
  {
    name: "a file with something else in it",
    edit: () => "null",
    title: "The file of this run is damaged",
    detail: /^Invalid.*wks_1\.json, put it back/s,
  },
];

test.for(cases)("$name: the Run tab gets why, and the run's agents", async (unreadable, { paseo, workspaceId }) => {
  const { edit, title, detail } = unreadable;
  await start(paseo, workspaceId);
  const refine = await paseo.waitForAgent("Refine");
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  const grandchild = await child.createChild({ title: "Read the docs", provider: "fake/large" });
  await refine.callTool("deliverer_report", report);
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  await replaceFile(paseo, workspaceId, edit);

  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events).toHaveLength(1);
  expect(events[0]).toEqual({
    run: null,
    unreadable: {
      reasons: [
        {
          title,
          detail: typeof detail === "string" ? detail : expect.stringMatching(detail),
          inSettings: false,
        },
      ],
      agents: [
        { id: refine.id, name: "Refine", depth: 0 },
        { id: child.id, name: "Explore", depth: 1 },
        { id: grandchild.id, name: "Read the docs", depth: 2 },
        { id: spec.id, name: "Spec", depth: 0 },
      ],
    },
  });
  expect(paseo.plugin.watch(allRunsSubscription, {}).events).toEqual([
    { runs: [{ workspaceId, stage: "Run", state: "failed", questions: 0 }] },
  ]);
});

test("the agents of an unreadable run read in the tools that would change it that these don't work", async ({
  paseo,
  workspaceId,
}) => {
  await start(paseo, workspaceId);
  const refine = await paseo.waitForAgent("Refine");
  await replaceFile(paseo, workspaceId, inNewerFormat);
  expect(refine.tools).toEqual(["deliverer_ask", "deliverer_report"]);
  for (const tool of refine.tools) {
    expect(refine.describe(tool), tool).toBe("Not available at the moment: the plugin cannot read this run.");
  }
});

test("neither its agents, the human nor Paseo can change an unreadable run", async ({ paseo, workspaceId }) => {
  await start(paseo, workspaceId);
  const refine = await paseo.waitForAgent("Refine");
  await replaceFile(paseo, workspaceId, inNewerFormat);
  const before = stored(paseo);

  // The fields are those of the version that the agent started with, which this one may not know.
  for (const [tool, input] of [
    ["deliverer_report", report],
    ["deliverer_report", { outline: "docs/outline.md" }],
    ["deliverer_ask", { questions: [question] }],
    ["deliverer_ask", { rounds: 2 }],
  ] as const) {
    expect(await refine.callTool(tool, input)).toEqual({ isError: true, text: REFUSED });
  }
  const { reasons } = await start(paseo, workspaceId);
  expect(reasons).toMatchObject([{ title: "This workspace already has a run" }]);

  await refine.hear("Go on without the plugin");
  // Its question reaches the human in the chat, because the question sheet is not there.
  expect(await refine.askPermission({ kind: "question", name: "AskUserQuestion" })).toBeUndefined();
  refine.allow();
  await refine.createChild({ title: "Explore", provider: "fake/small" });
  refine.endTurn();
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await paseo.reloadPlugin();
  // Longer than the plugin holds a notification back.
  await new Promise((resolve) => setTimeout(resolve, 300));

  expect(stored(paseo)).toEqual(before);
  expect(refine.messages).toEqual([]);
  expect(paseo.notifications).toEqual([]);
  expect(paseo.agents.map(({ created }) => created.title)).toEqual(["Refine", "Explore"]);
});

test("the other runs go on beside an unreadable one", async ({ paseo, workspaceId }) => {
  const directory = path.join(paseo.dataDir, "../sign-up");
  git(paseo.workspace(workspaceId).directory, "worktree", "add", "--quiet", "-b", "sign-up", directory);
  paseo.workspaces.push({ id: "wks_2", directory });
  await start(paseo, workspaceId);
  await paseo.waitForAgent("Refine");
  await start(paseo, "wks_2");
  await expect.poll(() => paseo.agents).toHaveLength(2);
  const refine = await paseo.waitForAgent("Refine");
  await replaceFile(paseo, workspaceId, inNewerFormat);

  await refine.callTool("deliverer_report", report);
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  expect(events.at(-1)?.runs).toEqual([
    { workspaceId: "wks_2", stage: "Spec", state: "running", questions: 0 },
    { workspaceId, stage: "Run", state: "failed", questions: 0 },
  ]);
  const { events: ofOther } = paseo.plugin.watch(runSubscription, { workspaceId: "wks_2" });
  expect(ofOther.at(-1)?.unreadable).toBeUndefined();
});

// What an update of the plugin does for a run in a newer format.
test("the run is there again once its file can be read", async ({ paseo, workspaceId }) => {
  await start(paseo, workspaceId);
  const refine = await paseo.waitForAgent("Refine");
  let good = "";
  await replaceFile(paseo, workspaceId, (text) => {
    good = text;
    return inNewerFormat();
  });
  await replaceFile(paseo, workspaceId, () => good);

  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  expect(events.at(-1)?.run?.work).toBe(work);
  expect(await refine.callTool("deliverer_report", report)).toMatchObject({ text: expect.stringMatching(/^Accepted/) });
});

// The human carries on by hand, and an agent that builds goes on starting child agents.
test("a child agent that starts later joins the list", async ({ paseo, workspaceId }) => {
  await start(paseo, workspaceId);
  const refine = await paseo.waitForAgent("Refine");
  await replaceFile(paseo, workspaceId, inNewerFormat);
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const names = () => events.at(-1)?.unreadable?.agents.map(({ name }) => name);
  await expect.poll(names).toEqual(["Refine"]);
  await refine.createChild({ title: "Explore", provider: "fake/large" });
  await expect.poll(names).toEqual(["Refine", "Explore"]);
});

test("the reason is there even if Paseo cannot list the agents", async ({ paseo, workspaceId }) => {
  await start(paseo, workspaceId);
  await paseo.waitForAgent("Refine");
  await replaceFile(paseo, workspaceId, inNewerFormat);
  paseo.cannotList = "Timed out";
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect
    .poll(() => events.at(-1)?.unreadable)
    .toMatchObject({
      reasons: [
        { title: "A newer version of the plugin stored this run" },
        { title: "Paseo could not list the agents of this run", detail: "Timed out" },
      ],
      agents: [],
    });
});

// Which workspaces belong to it is not known.
test("archiving the workspace of an unreadable run leaves its file and every other workspace alone", async ({
  paseo,
  workspaceId,
}) => {
  await start(paseo, workspaceId);
  const refine = await paseo.waitForAgent("Refine");
  const child = refine.createWorkspace("sign-up");
  await refine.createChild({ title: "Sign up", provider: "fake/large", workspaceId: child.id });
  write(child.directory, "form.txt");
  await replaceFile(paseo, workspaceId, inNewerFormat);
  const before = stored(paseo);
  expect(await paseo.plugin.archiveWarnings({ ...hookWorkspace, id: workspaceId })).toEqual([]);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(stored(paseo)).toEqual(before);
  expect(paseo.workspaces).toEqual([child]);
  expect(git(child.directory, "status", "--porcelain")).toBe("?? form.txt\n");
});

// Nobody knows whether it is finished, and its agents go on without the plugin.
test("no other run starts in the folder of an unreadable one", async ({ paseo, workspaceId }) => {
  const workspace = paseo.workspace(workspaceId);
  workspace.name = "Newsletter";
  await start(paseo, workspaceId);
  await paseo.waitForAgent("Refine");
  await replaceFile(paseo, workspaceId, inNewerFormat);
  paseo.workspaces.push({ id: "wks_2", directory: workspace.directory });
  expect((await start(paseo, "wks_2")).reasons).toEqual([
    {
      title: "The run “Newsletter” works in this folder",
      detail:
        "The plugin cannot read that run, so its agents may still be at work. Two runs would change the same files on the same branch. New work needs a new workspace with the isolation “New worktree”.",
      inSettings: false,
      run: workspaceId,
    },
  ]);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  expect((await start(paseo, "wks_2")).reasons).toEqual([]);
});
