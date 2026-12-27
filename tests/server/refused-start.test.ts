import { rmSync } from "node:fs";
import path from "node:path";
import { type Reason, runSubscription, startRunRpc } from "../../shared/run";
import type { Settings } from "../../shared/settings";
import type { Route } from "../../shared/stages";
import type { Paseo } from "./stand-in/paseo";
import { expect, fake, git, settings, test } from "./test";

const work = "Visitors leave their address to get the newsletter";

async function start(paseo: Paseo, route: Route = "simple"): Promise<Reason[]> {
  const { reasons } = await paseo.plugin.call(startRunRpc, { workspaceId: "wks_1", route, work });
  return reasons;
}

const titles = async (paseo: Paseo, route?: Route) => (await start(paseo, route)).map(({ title }) => title);
const folderOf = (paseo: Paseo) => paseo.workspace("wks_1").directory;
const SIMPLE_ROUTE_ROWS = [
  "refine",
  "mapTicket",
  "spec",
  "trim",
  "tickets",
  "implement",
  "pr",
  "implementer",
] as const satisfies (keyof Settings["rows"])[];
const allRowsBut = (...left: (keyof Settings["rows"])[]) =>
  Object.fromEntries(SIMPLE_ROUTE_ROWS.filter((name) => !left.includes(name)).map((name) => [name, fake]));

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

// Map ticket too, because Refine can end in a map.
test("every row that the Simple route uses is checked", async ({ paseo }) => {
  const broken = { ...fake, model: "medium" };
  paseo.settings = settings({ default: fake, ...Object.fromEntries(SIMPLE_ROUTE_ROWS.map((row) => [row, broken])) });
  expect(await titles(paseo)).toEqual(
    ["Refine", "Map ticket", "Spec", "Trim", "Tickets", "Implement", "Implementer", "PR"].map(
      (row) => `${row}: this model is no longer offered`,
    ),
  );
});

test("every row that the Complex route uses is checked", async ({ paseo }) => {
  const broken = { ...fake, model: "medium" };
  paseo.settings = settings({ default: fake, refine: broken, chart: broken, mapTicket: broken, implementer: broken });
  expect(await titles(paseo, "complex")).toEqual(
    ["Chart", "Map ticket", "Implementer"].map((row) => `${row}: this model is no longer offered`),
  );
});

// Chart belongs to the Complex route, and here no stage falls back to the Default row.
test("a row that the Simple route doesn't use is not checked", async ({ paseo }) => {
  const broken = { ...fake, model: "medium" };
  paseo.settings = settings({ default: broken, ...allRowsBut("implementer"), chart: broken });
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

// Only the file of Paseo's configuration has these. No row of this route uses Claude.
test("Paseo's tools have to be on for each provider that the route uses", async ({ paseo }) => {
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
