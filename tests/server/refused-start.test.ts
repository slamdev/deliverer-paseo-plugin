import { existsSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { vi } from "vitest";
import { continueRunRpc, type Reason, retryRpc, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import { setResultRpc } from "../../shared/set-result";
import type { Settings } from "../../shared/settings";
import type { Paseo } from "./stand-in/paseo";
import { bothOff, bothOn, claude, customReviewer, expect, fake, git, settings, test } from "./test";

const work = "Visitors leave their address to get the newsletter";

async function start(paseo: Paseo): Promise<Reason[]> {
  const { reasons } = await paseo.plugin.call(startRunRpc, { workspaceId: "wks_1", work });
  return reasons;
}

const titles = async (paseo: Paseo) => (await start(paseo)).map(({ title }) => title);
const folderOf = (paseo: Paseo) => paseo.workspace("wks_1").directory;
const OWN_ROWS = [
  "refine",
  "mapTicket",
  "spec",
  "trim",
  "tickets",
  "implement",
  "settle",
  "review",
  "pr",
  "merge",
  "rollout",
  "implementer",
] as const satisfies (keyof Settings["rows"])[];

// Every reason at once, so that the human doesn't run into them one after the other.
test("a refused start names every reason, starts and stores nothing, and can be tried again", async ({
  paseo,
  workspaceId,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  paseo.settings = settings({ default: { ...fake, model: "medium" }, pr: { ...fake, mode: "plan" } });
  paseo.config.tools = { enabled: false };
  git(folderOf(paseo), "switch", "--quiet", "--create", "main");
  expect(await titles(paseo)).toEqual([
    "Default: this model is no longer offered",
    "PR: this mode is no longer offered",
    "Paseo gives agents no tools",
    "This workspace is on the default branch",
  ]);

  await paseo.reloadPlugin();
  expect(events).toEqual([{ run: null }]);
  expect(paseo.plugin.watch(runSubscription, { workspaceId }).events).toEqual([{ run: null }]);
  expect(paseo.agents).toEqual([]);

  paseo.settings = settings({ default: fake });
  paseo.config.tools = { enabled: true };
  git(folderOf(paseo), "switch", "--quiet", "newsletter");
  expect(await start(paseo)).toEqual([]);
  await paseo.waitForAgent("Refine");
});

test("the Default row has to be set", async ({ paseo }) => {
  paseo.settings = settings({});
  expect(await start(paseo)).toEqual([
    { title: "The Default row is not set", detail: expect.stringContaining("Choose its provider"), inSettings: true },
  ]);
});

// Paseo reports settings of a newer version the same way as damaged ones, apart from the reason.
test("the settings have to be readable", async ({ paseo }) => {
  paseo.settings = { rows: { default: "fake" } };
  expect(await start(paseo)).toEqual([
    { title: "The settings cannot be read", detail: expect.stringContaining("expected object"), inSettings: true },
  ]);
});

test.for([
  [{ provider: "gone" }, "Default: this provider is no longer offered", "“gone”"],
  [{ model: "medium" }, "Default: this model is no longer offered", "“medium”"],
  [{ model: "small", thinking: "low" }, "Default: this thinking level is no longer offered", "“low”"],
  [{ mode: "plan" }, "Default: this mode is no longer offered", "“plan”"],
] as const)("what a row names has to be on offer: %o", async ([choice, title, value], { paseo }) => {
  paseo.settings = settings({ default: { ...fake, ...choice } });
  expect(await start(paseo)).toEqual([{ title, detail: expect.stringContaining(value), inSettings: true }]);
});

// Paseo still lists a provider that is switched off or whose program is missing.
test.for([{ enabled: false }, { status: "error" as const }])(
  "a provider that does not work is not on offer: %o",
  async (state, { paseo }) => {
    paseo.providers = paseo.providers.map((entry) => (entry.provider === "fake" ? { ...entry, ...state } : entry));
    expect(await start(paseo)).toEqual([
      {
        title: "Default: this provider is no longer offered",
        detail: expect.stringContaining("“Fake agent”"),
        inSettings: true,
      },
    ]);
  },
);

// Map ticket too, because any run can get a map.
test("the row of every stage and of every reviewer is checked", async ({ paseo }) => {
  const broken = { ...fake, model: "medium" };
  paseo.settings = settings(
    {
      default: fake,
      ...Object.fromEntries(OWN_ROWS.map((row) => [row, broken])),
    },
    bothOn({ ...claude, model: "medium" }),
  );
  expect(await titles(paseo)).toEqual(
    [
      "Refine",
      "Map ticket",
      "Spec",
      "Trim",
      "Tickets",
      "Implement",
      "Implementer",
      "Settle",
      "Review",
      "PR",
      "Merge",
      "Rollout",
      "Code review",
      "Security review",
    ].map((row) => `${row}: this model is no longer offered`),
  );
});

// The settings are from a version whose last stage was Ship, with a row of its own.
test("a stored row for Ship is dropped, and every other row still counts", async ({ paseo, workspaceId }) => {
  const own = { ...fake, model: "small", mode: "default" };
  const { rows, ...others } = settings({ default: fake, refine: own }, bothOn({ ...claude, model: "medium" })) as {
    rows: object;
  };
  paseo.settings = { ...others, rows: { ...rows, ship: { ...fake, model: "gone" } } };
  expect(await titles(paseo)).toEqual([
    "Code review: this model is no longer offered",
    "Security review: this model is no longer offered",
  ]);
  paseo.settings = { rows: { ...rows, ship: { ...fake, model: "gone" } } };
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  expect(refine.created.config).toEqual({ provider: "fake/small", modeId: "default" });
  await refine.callTool("deliverer_report", { briefing: "https://github.com/slamdev/newsletter/issues/7" });
  refine.endTurn();
  expect((await paseo.waitForAgent("Spec")).created.config).toEqual({ provider: "fake/large", modeId: "auto" });
});

// A reviewer that is switched off keeps its row.
test.for([bothOff({ ...claude, model: "medium" }), undefined])(
  "with no reviewer on, neither their rows nor that of Review are checked: %o",
  async (review, { paseo }) => {
    paseo.settings = settings({ default: fake, review: { ...fake, model: "medium" } }, review);
    expect(await start(paseo)).toEqual([]);
  },
);

test.for([
  ["codeReview", "Code review"],
  ["securityReview", "Security review"],
] as const)("only a reviewer that is on is checked, here %s", async ([id, name], { paseo }) => {
  const gone = { ...claude, mode: "plan" };
  paseo.settings = settings({ default: fake }, { ...bothOff(gone), [id]: { isOn: true, row: gone } });
  expect(await start(paseo)).toEqual([
    {
      title: `${name}: this mode is no longer offered`,
      detail: `The ${name} row is set to “plan”. Choose another mode.`,
      inSettings: true,
    },
  ]);
});

// Their commands exist nowhere else.
test("a provider that isn't Claude counts as no longer offered for Claude's two reviewers", async ({ paseo }) => {
  paseo.settings = settings({ default: claude }, bothOn(fake));
  expect(await start(paseo)).toEqual(
    ["Code review", "Security review"].map((name) => ({
      title: `${name}: this provider is no longer offered`,
      detail: `The ${name} row is set to “Fake agent”. Choose another provider.`,
      inSettings: true,
    })),
  );
});

test.for([
  ["a provider that extends Claude", claude],
  ["Claude itself", { ...claude, provider: "claude", model: "claude-opus-5-6" }],
] as const)("Claude's two reviewers can have %s, whatever the other rows are", async ([, row], { paseo }) => {
  paseo.settings = settings({ default: fake }, bothOn(row));
  expect(await start(paseo)).toEqual([]);
});

test("a Claude of a reviewer that is not available is refused like any other row's provider", async ({ paseo }) => {
  paseo.settings = settings({ default: fake }, { ...bothOn(), securityReview: { isOn: false, row: claude } });
  paseo.providers = paseo.providers.map((entry) => ({ ...entry, enabled: entry.provider !== claude.provider }));
  expect(await start(paseo)).toEqual([
    {
      title: "Code review: this provider is no longer offered",
      detail: "The Code review row is set to “Claude at work”. Choose another provider.",
      inSettings: true,
    },
  ]);
});

const NO_NAME = { title: "A custom reviewer has no name", detail: "Give it one, or switch it off.", inSettings: true };
const sameName = (name: string) => ({
  title: `Two reviewers are called “${name}”`,
  detail: "Give the custom one another name, or switch it off.",
  inSettings: true,
});
const noPrompt = (name: string) => ({
  title: `The reviewer “${name}” has no prompt`,
  detail: "Write one, or switch it off.",
  inSettings: true,
});

test.for([
  ["no name", [{ name: "" }], [NO_NAME]],
  // As a file that was edited by hand can have it.
  ["a name of white space", [{ name: " " }], [NO_NAME]],
  [
    "the name of one of Claude's two, also while that is off",
    [{ name: "security REVIEW" }],
    [sameName("Security review")],
  ],
  ["the name of another custom one", [{ name: "Speed" }, { id: "2", name: "speed" }], [sameName("Speed")]],
  ["no prompt", [{ prompt: "" }], [noPrompt("Performance")]],
  [
    "a model that is gone",
    [{ row: { ...fake, model: "medium" } }],
    [
      {
        title: "Performance: this model is no longer offered",
        detail: "The Performance row is set to “medium”. Choose another model.",
        inSettings: true,
      },
    ],
  ],
  [
    "no row",
    [{ row: null }],
    [
      {
        title: "Performance: this provider is no longer offered",
        detail: "The Performance row is not set. Choose a provider.",
        inSettings: true,
      },
    ],
  ],
] as const)("a custom reviewer with %s is refused, and not while it is off", async ([, parts, reasons], { paseo }) => {
  const custom = parts.map((part) => customReviewer(part));
  paseo.settings = settings({ default: fake }, { ...bothOff(), custom });
  expect(await start(paseo)).toEqual(reasons);
  paseo.settings = settings(
    { default: fake },
    { ...bothOff(), custom: custom.map((one) => ({ ...one, isOn: false })) },
  );
  expect(await start(paseo)).toEqual([]);
});

test("a custom reviewer may have the name of one that is off, and a provider of any type", async ({ paseo }) => {
  const custom = [
    customReviewer({ row: fake }),
    customReviewer({ id: "2", isOn: false }),
    customReviewer({ name: "Wording", row: claude }),
  ];
  paseo.settings = settings({ default: fake }, { ...bothOff(), custom });
  expect(await start(paseo)).toEqual([]);
});

// The Run tab tells reasons apart by their words, so none comes twice.
test("everything that is wrong with the reviewers is named at once, and once", async ({ paseo }) => {
  const gone = { ...fake, model: "medium" };
  const custom = [
    customReviewer({ id: "1", name: "", prompt: "", row: gone }),
    customReviewer({ id: "2", name: "", prompt: "", row: gone }),
    customReviewer({ id: "3", name: "Speed" }),
    customReviewer({ id: "4", name: "SPEED", prompt: "" }),
  ];
  paseo.settings = settings({ default: fake }, { ...bothOn({ ...claude, model: "medium" }), custom });
  expect(await titles(paseo)).toEqual([
    "Code review: this model is no longer offered",
    "Security review: this model is no longer offered",
    "A custom reviewer has no name",
    "The reviewer “New reviewer” has no prompt",
    "New reviewer: this model is no longer offered",
    "Two reviewers are called “Speed”",
    "The reviewer “SPEED” has no prompt",
  ]);
});

// Only a file that was edited by hand can be like that.
test("a reviewer that is on without a row is refused", async ({ paseo }) => {
  paseo.settings = settings({ default: fake }, { ...bothOn(), codeReview: { isOn: true, row: null } });
  expect(await start(paseo)).toEqual([
    {
      title: "Code review: this provider is no longer offered",
      detail: "The Code review row is not set. Choose a provider.",
      inSettings: true,
    },
  ]);
});

test("a Default row that no stage falls back to is not checked", async ({ paseo }) => {
  const broken = { ...fake, model: "medium" };
  paseo.settings = settings({
    default: broken,
    ...Object.fromEntries(OWN_ROWS.map((row) => [row, fake])),
    implementer: null,
  });
  expect(await start(paseo)).toEqual([]);
});

// Without tools an agent can neither ask nor report, and nothing in Paseo says that it lacks them.
test("Paseo's tools have to be on", async ({ paseo }) => {
  paseo.config.tools = { enabled: false };
  expect(await start(paseo)).toEqual([
    { title: "Paseo gives agents no tools", detail: expect.stringContaining("“Enable tools”"), inSettings: false },
  ]);
});

test("Paseo's tools for child agents have to be on", async ({ paseo }) => {
  paseo.config.tools = { enabled: true, groups: { orchestration: false } };
  expect(await start(paseo)).toEqual([
    {
      title: "Agents cannot start other agents",
      detail: expect.stringContaining("“Orchestration”"),
      inSettings: false,
    },
  ]);
});

// Only the file of Paseo's configuration has these. No row here uses Claude.
test("Paseo's tools have to be on for each provider that a row uses", async ({ paseo }) => {
  paseo.config.providers = { fake: { paseoTools: { enabled: false } }, claude: { paseoTools: { enabled: false } } };
  expect(await start(paseo)).toEqual([
    {
      title: "Paseo's tools are off for Fake agent",
      detail: expect.stringContaining("agents.providers.fake.paseoTools"),
      inSettings: false,
    },
  ]);
});

test.for([
  "create_agent",
  "create_workspace",
  "archive_workspace",
  "send_agent_prompt",
  "archive_agent",
  "cancel_agent",
  "subscribe_agent",
  "deliverer_skill",
])("a provider has to have the tool %s", async (tool, { paseo }) => {
  paseo.config.providers = { fake: { paseoTools: { disabledTools: ["create_schedule", tool] } } };
  const reasons = await start(paseo);
  expect(reasons).toEqual([
    {
      title: "Some of Paseo's tools are off for Fake agent",
      detail: expect.stringContaining(tool),
      inSettings: false,
    },
  ]);
  expect(reasons[0]?.detail).not.toContain("create_schedule");
});

// The Review agent reads a reviewer's long result with it, because Paseo cuts the message that brings it.
test.for([
  ["the provider of the Review row", { default: fake, review: claude }, "claude-work", "Claude at work"],
  ["the Default row's provider, which Review falls back to", { default: fake }, "fake", "Fake agent"],
] as const)("Review needs get_agent_activity from %s", async ([, rows, provider, label], { paseo }) => {
  paseo.config.providers = { [provider]: { paseoTools: { disabledTools: ["create_schedule", "get_agent_activity"] } } };
  paseo.settings = settings(rows, bothOn());
  expect(await start(paseo)).toEqual([
    {
      title: `Some of Paseo's tools are off for ${label}`,
      detail: expect.stringContaining("Remove “get_agent_activity” from “disabledTools”"),
      inSettings: false,
    },
  ]);
  paseo.settings = settings(rows, bothOff());
  expect(await start(paseo)).toEqual([]);
});

test("get_agent_activity may be off for a provider that the Review agent does not use", async ({ paseo }) => {
  paseo.config.providers = { fake: { paseoTools: { disabledTools: ["get_agent_activity"] } } };
  paseo.settings = settings({ default: fake, review: claude }, bothOn());
  expect(await start(paseo)).toEqual([]);
});

// A reviewer only writes a last message.
test.for([{ enabled: false }, { disabledTools: ["create_agent", "get_agent_activity", "deliverer_skill"] }])(
  "a provider that only reviewers use needs none of Paseo's tools: %o",
  async (paseoTools, { paseo }) => {
    paseo.config.providers = { "claude-work": { paseoTools } };
    paseo.settings = settings({ default: fake }, { ...bothOn(), custom: [customReviewer({ row: claude })] });
    expect(await start(paseo)).toEqual([]);
  },
);

test("a tool that no run needs may be off", async ({ paseo }) => {
  paseo.config.providers = { fake: { paseoTools: { enabled: true, disabledTools: ["create_schedule"] } } };
  paseo.config.tools = { enabled: true, groups: { orchestration: true, schedules: false } };
  expect(await start(paseo)).toEqual([]);
});

test.for(["main", "master"])("without a remote, %s is the default branch", async (branch, { paseo }) => {
  git(folderOf(paseo), "switch", "--quiet", "--create", branch);
  expect(await start(paseo)).toEqual([
    {
      title: "This workspace is on the default branch",
      detail: expect.stringMatching(new RegExp(`“${branch}”.*New worktree`)),
      inSettings: false,
    },
  ]);
});

// A made-up remote whose default branch is `trunk`, beside a branch `main`.
function addRemote(paseo: Paseo): string {
  const folder = folderOf(paseo);
  const remote = path.join(folder, "../remote.git");
  git(folder, "branch", "main");
  git(folder, "branch", "trunk");
  git(folder, "clone", "--quiet", "--bare", folder, remote);
  git(remote, "symbolic-ref", "HEAD", "refs/heads/trunk");
  git(folder, "remote", "add", "origin", remote);
  return folder;
}

test("with a remote, its default branch counts", async ({ paseo }) => {
  const folder = addRemote(paseo);
  git(folder, "fetch", "--quiet");
  git(folder, "remote", "set-head", "origin", "--auto");
  git(folder, "switch", "--quiet", "trunk");
  expect(await titles(paseo)).toEqual(["This workspace is on the default branch"]);
  git(folder, "switch", "--quiet", "main");
  expect(await start(paseo)).toEqual([]);
});

// Git notes the remote's default branch when it clones, and not in every version when it fetches.
test("a remote that Git has noted no default branch for is asked", async ({ paseo }) => {
  const folder = addRemote(paseo);
  git(folder, "switch", "--quiet", "trunk");
  expect(await titles(paseo)).toEqual(["This workspace is on the default branch"]);
  git(folder, "switch", "--quiet", "main");
  expect(await start(paseo)).toEqual([]);
});

// Such as `master`, which became `main` after the clone.
test("a default branch that the remote has renamed since counts under its new name", async ({ paseo }) => {
  const folder = addRemote(paseo);
  git(folder, "fetch", "--quiet");
  git(folder, "remote", "set-head", "origin", "--auto");
  const remote = path.join(folder, "../remote.git");
  git(remote, "symbolic-ref", "HEAD", "refs/heads/main");
  git(folder, "switch", "--quiet", "main");
  expect(await titles(paseo)).toEqual(["This workspace is on the default branch"]);
  // What Git has noted is all there is while the remote doesn't answer.
  rmSync(remote, { recursive: true });
  git(folder, "switch", "--quiet", "trunk");
  expect(await titles(paseo)).toEqual(["This workspace is on the default branch"]);
  git(folder, "switch", "--quiet", "main");
  expect(await start(paseo)).toEqual([]);
});

// The checked-out branch of a remote that is a working copy.
test("what the remote answers and what Git has noted both count", async ({ paseo }) => {
  const folder = addRemote(paseo);
  git(folder, "fetch", "--quiet");
  git(folder, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  for (const branch of ["main", "trunk"]) {
    git(folder, "switch", "--quiet", branch);
    expect(await titles(paseo)).toEqual(["This workspace is on the default branch"]);
  }
});

// Nobody sits at the machine where Paseo runs.
test("asking the remote opens no window for a login", async ({ paseo }) => {
  const folder = folderOf(paseo);
  const server = createServer((_request, response) => {
    response.writeHead(401, { "WWW-Authenticate": 'Basic realm="Git"' }).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  git(folder, "remote", "add", "origin", `http://127.0.0.1:${port}/newsletter.git`);
  const [program, asked] = [path.join(paseo.dataDir, "ask"), path.join(paseo.dataDir, "asked")];
  writeFileSync(program, `#!/bin/sh\ntouch "${asked}"\necho someone\n`, { mode: 0o755 });
  vi.stubEnv("SSH_ASKPASS", program);
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  try {
    expect(await start(paseo)).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    server.close();
  }
  expect(existsSync(asked)).toBe(false);
});

test("a remote that does not answer leaves main and master", async ({ paseo }) => {
  const folder = folderOf(paseo);
  git(folder, "remote", "add", "origin", path.join(folder, "../nowhere.git"));
  git(folder, "switch", "--quiet", "--create", "main");
  expect(await titles(paseo)).toEqual(["This workspace is on the default branch"]);
});

test("a branch has to be checked out", async ({ paseo }) => {
  git(folderOf(paseo), "switch", "--quiet", "--detach");
  expect(await start(paseo)).toEqual([
    { title: "No branch is checked out here", detail: expect.stringContaining("New worktree"), inSettings: false },
  ]);
});

test("the folder has to be a Git repository", async ({ paseo }) => {
  rmSync(path.join(folderOf(paseo), ".git"), { recursive: true });
  expect(await start(paseo)).toEqual([
    {
      title: "This folder is not a Git repository",
      detail: expect.stringContaining("New worktree"),
      inSettings: false,
    },
  ]);
});

// Such as one that belongs to another user, or one with a damaged configuration.
test("a repository that Git refuses to work in is named with Git's own reason", async ({ paseo }) => {
  writeFileSync(path.join(folderOf(paseo), ".git/config"), "[core\n");
  expect(await start(paseo)).toEqual([
    {
      title: "Git cannot work in this folder",
      detail: expect.stringMatching(/^fatal: bad config line 1 in file .*config$/),
      inSettings: false,
    },
  ]);
});

// Its disk is not mounted, or the human has deleted it.
test("a run whose folder is gone keeps no other from starting", async ({ paseo, workspaceId }) => {
  const own = path.join(paseo.dataDir, "own");
  git(folderOf(paseo), "worktree", "add", "--quiet", "-b", "own", own);
  paseo.workspaces.push({ id: "wks_own", directory: own });
  await paseo.plugin.call(startRunRpc, { workspaceId: "wks_own", work });
  await paseo.waitForAgent("Refine");
  rmSync(own, { recursive: true });
  expect((await paseo.plugin.call(startRunRpc, { workspaceId, work })).reasons).toEqual([]);
});

test("a finished run keeps no other from starting in its folder", async ({ paseo, workspaceId }) => {
  await start(paseo);
  const issue = "https://github.com/slamdev/newsletter/issues/1";
  const pr = "https://github.com/slamdev/newsletter/pull/9";
  for (const [stage, report] of [
    ["Refine", { briefing: issue }],
    ["Spec", { spec: issue, title: "Visitors get the newsletter" }],
    ["Trim", { spec: issue }],
    ["Tickets", { tickets: [{ reference: issue, title: "Visitors sign up" }] }],
    ["Implement", { pr }],
    ["Settle", { pr }],
    ["PR", { pr }],
    ["Merge", { merged: true }],
    ["Rollout", { ending: "shipped" }],
  ] as const) {
    const agent = await paseo.waitForAgent(stage);
    expect(await agent.callTool("deliverer_report", report)).not.toHaveProperty("isError");
    agent.endTurn();
  }
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.summary).toBeTruthy();
  paseo.workspaces.push({ id: "wks_2", directory: folderOf(paseo) });
  expect((await paseo.plugin.call(startRunRpc, { workspaceId: "wks_2", work })).reasons).toEqual([]);
});

// Paseo offers the project's own folder first for a new workspace.
test("a run is refused in the folder of an unfinished one, also of its child workspaces", async ({ paseo }) => {
  paseo.workspace("wks_1").name = "Newsletter";
  expect(await start(paseo)).toEqual([]);
  const refine = await paseo.waitForAgent("Refine");
  const child = refine.createWorkspace("sign-up");
  await refine.createChild({ title: "Explore", provider: "fake/large", workspaceId: child.id });
  paseo.workspaces.push({ id: "wks_2", directory: folderOf(paseo) }, { id: "wks_3", directory: child.directory });
  const startIn = async (workspaceId: string) => (await paseo.plugin.call(startRunRpc, { workspaceId, work })).reasons;
  const reason = {
    title: "The run “Newsletter” works in this folder",
    detail:
      "Two runs would change the same files on the same branch. New work needs a new workspace with the isolation “New worktree”.",
    inSettings: false,
    run: "wks_1",
  };
  expect(await startIn("wks_2")).toEqual([reason]);
  expect(await startIn("wks_3")).toEqual([reason]);
  expect(paseo.agents).toHaveLength(2);

  // Nobody works there any more once its workspace is archived.
  await paseo.archiveWorkspace("wks_1", { force: true });
  expect(await startIn("wks_2")).toEqual([]);
});

// Its workspace was archived when the other one was started, so nothing kept that from starting.
test("a stopped run doesn't go on while another one works in its folder", async ({ paseo, workspaceId }) => {
  expect(await start(paseo)).toEqual([]);
  const refine = await paseo.waitForAgent("Refine");
  const workspace = paseo.workspace(workspaceId);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  const other = { id: "wks_2", directory: workspace.directory, name: "Newsletter" };
  paseo.workspaces.push(other);
  expect((await paseo.plugin.call(startRunRpc, { workspaceId: other.id, work })).reasons).toEqual([]);
  await expect.poll(() => paseo.agents).toHaveLength(2);
  paseo.restoreWorkspace(workspace);

  const refused =
    "The run “Newsletter” works in the same folder, and both would change the same files on the same branch. Stop that run or archive its workspace first.";
  expect(await paseo.plugin.call(continueRunRpc, { workspaceId })).toEqual({ refused });
  const asItIs = { withAnswers: false, corrections: [] };
  expect(await paseo.plugin.call(retryRpc, { agentId: refine.id, ...asItIs })).toEqual({ refused });
  const byHand = {
    stage: "refine",
    field: "briefing",
    value: "https://github.com/slamdev/newsletter/issues/1",
  } as const;
  expect(await paseo.plugin.call(setResultRpc, { workspaceId, ...byHand })).toEqual({ refused });
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(refine.messages).toEqual([]);
  expect(paseo.agents).toHaveLength(2);

  // The one that is stopped is in nobody's way.
  const [, theirs] = paseo.agents;
  await paseo.plugin.call(stopRunRpc, { workspaceId: other.id });
  await expect.poll(() => theirs?.isInTurn).toBe(false);
  expect(await paseo.plugin.call(continueRunRpc, { workspaceId: other.id })).toEqual({ refused: null });
  await expect.poll(() => theirs?.messages).toHaveLength(1);
  await paseo.plugin.call(stopRunRpc, { workspaceId: other.id });
  expect(await paseo.plugin.call(continueRunRpc, { workspaceId })).toEqual({ refused: null });
  await expect.poll(() => refine.messages).toHaveLength(1);
});
