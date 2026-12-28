import { rmSync } from "node:fs";
import path from "node:path";
import { type Reason, runSubscription, startRunRpc } from "../../shared/run";
import type { Settings } from "../../shared/settings";
import type { Paseo } from "./stand-in/paseo";
import { claude, expect, fake, git, settings, test } from "./test";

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
  "ship",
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
test("the row of every stage is checked", async ({ paseo }) => {
  const broken = { ...fake, model: "medium" };
  paseo.settings = settings(
    {
      default: fake,
      ...Object.fromEntries(OWN_ROWS.map((row) => [row, broken])),
      review: { ...claude, model: "medium" },
    },
    { isOn: true },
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
      "Ship",
    ].map((row) => `${row}: this model is no longer offered`),
  );
});

// Its row stays in the settings when it is switched off.
test.for([{ isOn: false }, undefined])(
  "the row of Review is not checked while that is off: %o",
  async (review, { paseo }) => {
    paseo.settings = settings({ default: fake, review: { ...fake, model: "medium" } }, review);
    expect(await start(paseo)).toEqual([]);
  },
);

// Its two commands exist nowhere else.
test.for([
  ["Default", { default: fake }],
  ["Review", { default: claude, review: fake }],
] as const)("while Review is on, its row has to be Claude, here the row %s", async ([name, rows], { paseo }) => {
  paseo.settings = settings(rows, { isOn: true });
  expect(await start(paseo)).toEqual([
    {
      title: "Review needs Claude",
      detail: `Its two commands exist only there, but the ${name} row is set to “Fake agent”. Choose Claude in the Review row.`,
      inSettings: true,
    },
  ]);

  paseo.settings = settings(rows, { isOn: false });
  expect(await start(paseo)).toEqual([]);
});

test.for([
  ["a provider that extends Claude", { default: claude }],
  ["a provider that extends Claude in its own row", { default: fake, review: claude }],
  ["Claude itself", { default: fake, review: { ...claude, provider: "claude", model: "claude-opus-5-6" } }],
] as const)("Review can start with %s", async ([, rows], { paseo }) => {
  paseo.settings = settings(rows, { isOn: true });
  expect(await start(paseo)).toEqual([]);
});

test("a Claude for Review that is not available is refused like any other row's provider", async ({ paseo }) => {
  paseo.settings = settings({ default: fake, review: claude }, { isOn: true });
  paseo.providers = paseo.providers.map((entry) => ({ ...entry, enabled: entry.provider !== claude.provider }));
  expect(await start(paseo)).toEqual([
    {
      title: "Review: this provider is no longer offered",
      detail: "The Review row is set to “Claude at work”. Choose another provider.",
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

test.for(["create_agent", "create_workspace", "archive_workspace", "send_agent_prompt", "deliverer_skill"])(
  "a provider has to have the tool %s",
  async (tool, { paseo }) => {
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
  },
);

// The Review agent reads a reviewer's long result with it, because Paseo cuts the message that brings it.
test.for([
  ["the provider of the Review row", { default: fake, review: claude }, "claude-work", "Claude at work"],
  ["the Default row's provider, which Review falls back to", { default: claude }, "claude-work", "Claude at work"],
] as const)("Review needs get_agent_activity from %s", async ([, rows, provider, label], { paseo }) => {
  paseo.config.providers = { [provider]: { paseoTools: { disabledTools: ["create_schedule", "get_agent_activity"] } } };
  paseo.settings = settings(rows, { isOn: true });
  expect(await start(paseo)).toEqual([
    {
      title: `Some of Paseo's tools are off for ${label}`,
      detail: expect.stringContaining("Remove “get_agent_activity” from “disabledTools”"),
      inSettings: false,
    },
  ]);
  paseo.settings = settings(rows, { isOn: false });
  expect(await start(paseo)).toEqual([]);
});

test("get_agent_activity may be off for a provider that the Review agent does not use", async ({ paseo }) => {
  paseo.config.providers = { fake: { paseoTools: { disabledTools: ["get_agent_activity"] } } };
  paseo.settings = settings({ default: fake, review: claude }, { isOn: true });
  expect(await start(paseo)).toEqual([]);
});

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
