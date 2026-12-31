import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { allRunsSubscription, continueRunRpc, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import type { Paseo, Workspace } from "./stand-in/paseo";
import { agentsContinue, bothOn, commit, expect, fake, git, settings, test as base, write } from "./test";

const work = "Visitors leave their address to get the newsletter";
const forge = "https://github.com/slamdev/newsletter";
const pr = `${forge}/pull/9`;

interface Child {
  agent: Agent;
  workspace: Workspace;
}

interface Play {
  implement: Agent;
  // An implementer that has started in a new workspace of its own, on a branch with this name.
  startChild(branch: string): Promise<Child>;
  // Ends the stage.
  report(): Promise<void>;
  // What the Run tab names as left.
  leftovers(): { workspaces: { directory: string; why: string }[]; branches: string[] } | undefined;
  // The run's own folder.
  root: string;
  branches(): string[];
  read(branch: string, file: string): string;
}

const NO_BRANCH = "No branch is checked out in it, so its commits belong to none.";

const test = base.extend<{ play: Play }>({
  play: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    let implement = await paseo.waitForAgent("Refine");
    const reports = [
      ["Spec", { briefing: `${forge}/issues/1` }],
      ["Trim", { spec: `${forge}/issues/2`, title: "Visitors get the newsletter" }],
      ["Tickets", { spec: `${forge}/issues/2` }],
      ["Implement", { tickets: [{ reference: `${forge}/issues/3`, title: "Visitors sign up" }] }],
    ] as const;
    for (const [next, report] of reports) {
      await implement.callTool("deliverer_report", report);
      implement.endTurn();
      implement = await paseo.waitForAgent(next);
    }
    const root = paseo.workspace(workspaceId).directory;
    await use({
      implement,
      root,
      startChild: async (branch) => {
        const workspace = implement.createWorkspace(branch);
        const agent = await implement.createChild({
          title: branch,
          provider: "fake/large",
          workspaceId: workspace.id,
        });
        return { agent, workspace };
      },
      report: async () => {
        expect(await implement.callTool("deliverer_report", { pr })).not.toHaveProperty("isError");
        implement.endTurn();
      },
      leftovers: () => paseo.plugin.watch(runSubscription, { workspaceId }).events[0]?.run?.leftovers,
      branches: () => git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads").trim().split("\n"),
      read: (branch, file) => git(root, "show", `${branch}:${file}`),
    });
  },
});

const text = "Written by an agent\n";
// Longer than anything here takes, for what must not happen.
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 300));

async function startPr(paseo: Paseo): Promise<Agent> {
  const settle = await paseo.waitForAgent("Settle");
  await settle.callTool("deliverer_report", { pr });
  settle.endTurn();
  return paseo.waitForAgent("PR");
}

async function startMerge(paseo: Paseo): Promise<Agent> {
  const prAgent = await startPr(paseo);
  await prAgent.callTool("deliverer_report", { pr });
  prAgent.endTurn();
  return paseo.waitForAgent("Merge");
}

// Resolves to the last agent of a run that has finished.
async function finishRun(paseo: Paseo): Promise<Agent> {
  const merge = await startMerge(paseo);
  await merge.callTool("deliverer_report", { merged: true });
  merge.endTurn();
  const rollout = await paseo.waitForAgent("Rollout");
  await rollout.callTool("deliverer_report", { ending: "shipped" });
  rollout.endTurn();
  return rollout;
}

test("the stage's report clears a workspace, and deletes its branch once that is merged", async ({ paseo, play }) => {
  const { agent, workspace } = await play.startChild("sign-up");
  commit(workspace.directory, "form.txt");
  agent.endTurn();
  git(play.root, "merge", "--quiet", "sign-up");
  await aMoment();
  expect(paseo.workspaces).toContain(workspace);

  await play.report();
  await expect.poll(() => play.branches()).toEqual(["newsletter"]);
  expect(paseo.workspaces).not.toContain(workspace);
  expect(existsSync(workspace.directory)).toBe(false);
  expect(play.read("newsletter", "form.txt")).toBe(text);
  await aMoment();
  expect(play.leftovers()).toBeUndefined();
});

test("a running agent is stopped, what it left uncommitted is committed, and its unmerged branch is named", async ({
  paseo,
  play,
}) => {
  const { agent, workspace } = await play.startChild("sign-up");
  const { directory } = workspace;
  commit(directory, "form.txt", "old.txt");
  writeFileSync(path.join(directory, "form.txt"), "Changed\n");
  rmSync(path.join(directory, "old.txt"));
  write(directory, "pages/new one.txt");

  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(agent.snapshot.status).toBe("closed");
  expect(paseo.workspaces).not.toContain(workspace);
  expect(existsSync(directory)).toBe(false);
  expect(play.branches()).toEqual(["newsletter", "sign-up"]);
  expect(git(play.root, "ls-tree", "-r", "--name-only", "sign-up").trim().split("\n")).toEqual([
    "form.txt",
    "pages/new one.txt",
  ]);
  expect(play.read("sign-up", "form.txt")).toBe("Changed\n");
  // The run's own folder is as it was.
  expect(git(play.root, "status", "--porcelain")).toBe("");
});

test("files that a merged branch still has uncommitted make it an unmerged one", async ({ play }) => {
  const { workspace } = await play.startChild("sign-up");
  commit(workspace.directory, "form.txt");
  git(play.root, "merge", "--quiet", "sign-up");
  write(workspace.directory, "later.txt");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(play.read("sign-up", "later.txt")).toBe(text);
});

// Paseo copies it into every new worktree, and takes the commands that it runs before the deletion from the copy.
test("the human's own paseo.json gets into no branch, and is there until the folder is deleted", async ({
  paseo,
  play,
}) => {
  const config = '{ "worktree": { "teardown": "docker compose down" } }\n';
  const start = async (branch: string) => {
    const { workspace } = await play.startChild(branch);
    writeFileSync(path.join(workspace.directory, "paseo.json"), config);
    return workspace;
  };
  writeFileSync(path.join(play.root, "paseo.json"), config);
  const [merged, unmerged, changed, kept] = [
    await start("sign-up"),
    await start("leave"),
    await start("own-config"),
    await start("kept"),
  ];
  write(unmerged.directory, "form.txt");
  writeFileSync(path.join(changed.directory, "paseo.json"), "{}\n");
  const seen = new Map<string, boolean>();
  paseo.duringArchive = ({ id, directory }, moment) => {
    if (id === kept.id) paseo.agents.find(({ workspaceId }) => workspaceId === id)?.startTurn();
    if (moment === "before deletion") seen.set(directory, existsSync(path.join(directory, "paseo.json")));
  };
  // The report hears of the uncommitted file once.
  await play.implement.callTool("deliverer_report", { pr });
  await play.report();
  await expect.poll(play.leftovers).toEqual({
    workspaces: [{ directory: kept.directory, why: expect.any(String) }],
    branches: ["leave", "own-config"],
  });
  expect(play.branches()).toEqual(["kept", "leave", "newsletter", "own-config"]);
  expect(git(play.root, "ls-tree", "--name-only", "leave")).toBe("form.txt\n");
  expect(play.read("own-config", "paseo.json")).toBe("{}\n");
  expect(Object.fromEntries(seen)).toEqual({
    [merged.directory]: true,
    [unmerged.directory]: true,
    [changed.directory]: true,
  });
  expect(git(kept.directory, "status", "--porcelain")).toBe("?? paseo.json\n");
  expect(readFileSync(path.join(play.root, "paseo.json"), "utf8")).toBe(config);
});

test("a merge that an agent was in the middle of is kept as it stands", async ({ play }) => {
  const { workspace } = await play.startChild("sign-up");
  const form = path.join(workspace.directory, "form.txt");
  commit(workspace.directory, "form.txt");
  writeFileSync(path.join(play.root, "form.txt"), "Another one\n");
  git(play.root, "add", ".");
  git(play.root, "commit", "--quiet", "--message", "Add another form");
  expect(() => git(workspace.directory, "merge", "--quiet", "newsletter")).toThrow();
  const conflict = readFileSync(form, "utf8");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(play.read("sign-up", "form.txt")).toBe(conflict);
});

test("a workspace whose files cannot be committed stays, until they can", async ({ paseo, workspaceId, play }) => {
  const { workspace } = await play.startChild("sign-up");
  write(workspace.directory, "form.txt");
  const hook = path.join(play.root, ".git/hooks/pre-commit");
  writeFileSync(hook, "#!/bin/sh\necho 'The linter found 3 errors' >&2\nexit 1\n");
  chmodSync(hook, 0o755);

  await play.report();
  const why = "Its uncommitted files could not be committed. The linter found 3 errors";
  await expect.poll(play.leftovers).toEqual({ workspaces: [{ directory: workspace.directory, why }], branches: [] });
  expect(paseo.workspaces).toContain(workspace);
  expect(readFileSync(path.join(workspace.directory, "form.txt"), "utf8")).toBe(text);

  rmSync(hook);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(paseo.workspaces).not.toContain(workspace);
  expect(play.read("sign-up", "form.txt")).toBe(text);
});

test("a workspace that stayed is no longer named once the human has dealt with it", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  write(workspace.directory, "form.txt");
  const hook = path.join(play.root, ".git/hooks/pre-commit");
  writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await play.report();
  await expect.poll(play.leftovers).toMatchObject({ workspaces: [{ directory: workspace.directory }] });

  rmSync(hook);
  git(workspace.directory, "add", ".");
  git(workspace.directory, "commit", "--quiet", "--message", "Add the form");
  git(play.root, "merge", "--quiet", "sign-up");
  // The next stage ends before the human archives it, and another one after that.
  const prAgent = await startPr(paseo);
  await aMoment();
  expect(play.leftovers()).toMatchObject({ workspaces: [{ directory: workspace.directory }] });
  await paseo.archiveWorkspace(workspace.id);
  await prAgent.callTool("deliverer_report", { pr });
  prAgent.endTurn();
  await expect.poll(play.leftovers).toBeUndefined();
  await expect.poll(play.branches).toEqual(["newsletter"]);
});

test("a folder that a newer workspace uses is not named as left behind", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  paseo.duringArchive = ({ directory }, moment) => {
    if (moment !== "before deletion") return;
    write(directory, "form.txt");
    paseo.workspaces.push({ ...workspace, id: "wks_newer" });
  };
  await play.report();
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1", "wks_newer"]);
  await aMoment();
  expect(play.leftovers()).toBeUndefined();
});

test("a workspace whose repository is gone or can't be read doesn't keep the others from being cleared", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const [gone, broken] = ["gone", "broken"].map((name) => path.join(paseo.dataDir, name)) as [string, string];
  for (const directory of [gone, broken]) {
    git(play.root, "clone", "--quiet", ".", directory);
    const id = `wks_${path.basename(directory)}`;
    paseo.workspaces.push({ id, directory, parentWorkspaceId: workspaceId });
    const child = await play.implement.createChild({ title: id, provider: "fake/large", workspaceId: id });
    child.endTurn();
  }
  const { workspace } = await play.startChild("sign-up");
  await aMoment();
  rmSync(gone, { recursive: true });
  rmSync(path.join(broken, ".git/HEAD"));
  await play.report();
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1"]);
  await expect.poll(play.branches).toEqual(["newsletter"]);
  expect(existsSync(workspace.directory)).toBe(false);
  expect(play.leftovers()).toEqual({
    workspaces: [{ directory: broken, why: expect.stringContaining("Git cannot list the branches") }],
    branches: [],
  });
});

// The plugin made neither the commit nor a branch for it, so nobody knows whose it is.
test("a workspace on a commit from elsewhere that belongs to no branch stays", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  const elsewhere = git(play.root, "commit-tree", "-m", "Elsewhere", "HEAD^{tree}").trim();
  git(workspace.directory, "switch", "--quiet", "--detach", elsewhere);
  await play.report();
  await expect
    .poll(play.leftovers)
    .toEqual({ workspaces: [{ directory: workspace.directory, why: NO_BRANCH }], branches: [] });
  expect(paseo.workspaces).toContain(workspace);
});

test("uncommitted files without a branch to commit them to stay", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--detach");
  write(workspace.directory, "form.txt");
  await play.report();
  await expect
    .poll(play.leftovers)
    .toMatchObject({ workspaces: [{ why: expect.stringContaining("No branch is checked out in it.") }] });
  expect(paseo.workspaces).toContain(workspace);
  expect(existsSync(path.join(workspace.directory, "form.txt"))).toBe(true);
});

// Git commits only a pointer to it.
test("a workspace with a repository of its own inside stays", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  const inner = path.join(workspace.directory, "library");
  git(workspace.directory, "init", "--quiet", inner);
  for (const [name, value] of [
    ["user.name", "Test"],
    ["user.email", "test@example.com"],
  ] as const) {
    git(inner, "config", name, value);
  }
  commit(inner, "form.txt");
  await play.report();
  await expect
    .poll(play.leftovers)
    .toMatchObject({ workspaces: [{ why: expect.stringContaining("another repository inside") }] });
  expect(paseo.workspaces).toContain(workspace);
  expect(existsSync(path.join(inner, "form.txt"))).toBe(true);
});

// Someone commits to it from elsewhere, between the look and the deletion.
test("a merged branch that gets another commit at the last moment is not deleted", async ({ paseo, play }) => {
  const { agent, workspace } = await play.startChild("sign-up");
  commit(workspace.directory, "form.txt");
  agent.endTurn();
  await paseo.archiveWorkspace(workspace.id);
  git(play.root, "merge", "--quiet", "sign-up");
  // Stands before Git, and moves the branch once Git was asked which worktrees use it.
  const bin = path.join(paseo.dataDir, "bin");
  mkdirSync(bin);
  const script = `#!/bin/sh
PATH="\${PATH#*:}"
git "$@"
code=$?
[ "$1" = worktree ] && git update-ref refs/heads/sign-up "$(git commit-tree -p sign-up -m Later 'sign-up^{tree}')"
exit $code
`;
  writeFileSync(path.join(bin, "git"), script, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  vi.unstubAllEnvs();
  expect(git(play.root, "log", "-1", "--format=%s", "sign-up")).toBe("Later\n");
});

// Paseo names the branch of a new workspace once it knows what its agent does.
test("a branch is found again after it was renamed", async ({ play }) => {
  const [merged, unmerged] = [await play.startChild("quick-fox"), await play.startChild("lazy-dog")];
  git(merged.workspace.directory, "branch", "--move", "sign-up");
  git(unmerged.workspace.directory, "branch", "--move", "leave");
  commit(merged.workspace.directory, "form.txt");
  commit(unmerged.workspace.directory, "leave.txt");
  git(play.root, "merge", "--quiet", "sign-up");
  // Also one that was created and renamed since the agent began.
  git(merged.workspace.directory, "switch", "--quiet", "--create", "slow-cat");
  git(merged.workspace.directory, "branch", "--move", "clean-up");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["leave"] });
  expect(play.branches()).toEqual(["leave", "newsletter"]);
});

test("every branch that was seen in a workspace counts", async ({ play }) => {
  const { workspace } = await play.startChild("sign-up");
  commit(workspace.directory, "form.txt");
  git(workspace.directory, "switch", "--quiet", "--create", "leave");
  commit(workspace.directory, "leave.txt");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up", "leave"] });
  expect(play.branches()).toEqual(["leave", "newsletter", "sign-up"]);
});

test("the default branch is never deleted, nor one that is checked out elsewhere", async ({ paseo, play }) => {
  git(play.root, "branch", "main");
  const [onMain, elsewhere] = [await play.startChild("sign-up"), await play.startChild("leave")];
  git(onMain.workspace.directory, "switch", "--quiet", "main");
  git(elsewhere.workspace.directory, "switch", "--quiet", "--detach");
  git(play.root, "worktree", "add", "--quiet", path.join(paseo.dataDir, "own"), "leave");
  await play.report();
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1"]);
  await expect.poll(play.branches).toEqual(["leave", "main", "newsletter"]);
  await aMoment();
  expect(play.branches()).toEqual(["leave", "main", "newsletter"]);
});

// Git lists its worktree as detached meanwhile.
test("a merged branch that a stopped agent was rebasing or bisecting is not deleted", async ({ paseo, play }) => {
  const children = [await play.startChild("sign-up"), await play.startChild("leave")];
  const [rebasing, bisecting] = children.map(({ workspace }) => workspace.directory) as [string, string];
  commit(rebasing, "form.txt");
  commit(bisecting, "leave.txt");
  git(play.root, "branch", "idea");
  git(play.root, "merge", "--quiet", "sign-up", "leave");
  git(play.root, "switch", "--quiet", "idea");
  writeFileSync(path.join(play.root, "form.txt"), "Another one\n");
  git(play.root, "add", ".");
  git(play.root, "commit", "--quiet", "--message", "Add another form");
  git(play.root, "switch", "--quiet", "newsletter");
  expect(() => git(rebasing, "rebase", "--quiet", "idea")).toThrow();
  git(bisecting, "bisect", "start", "leave", "leave~1");
  git(bisecting, "switch", "--quiet", "--detach");
  // Something of theirs that keeps their workspaces.
  for (const directory of [rebasing, bisecting]) git(directory, "init", "--quiet", path.join(directory, "library"));
  await play.report();
  await expect.poll(play.leftovers).toMatchObject({ workspaces: { length: 2 } });
  await aMoment();
  expect(play.branches()).toEqual(expect.arrayContaining(["leave", "sign-up"]));
  expect(paseo.workspaces).toEqual(expect.arrayContaining(children.map(({ workspace }) => workspace)));
});

// Git still lists such a worktree once its folder is gone with the one around it.
test("the merged branch of a worktree inside a workspace is deleted with it", async ({ play }) => {
  const { workspace } = await play.startChild("sign-up");
  ignoreBuild(workspace.directory);
  const inner = path.join(workspace.directory, "build/inner");
  git(workspace.directory, "worktree", "add", "--quiet", "-b", "inner", inner);
  commit(inner, "form.txt");
  git(play.root, "merge", "--quiet", "inner");
  await play.report();
  await expect.poll(play.branches).toEqual(["newsletter"]);
  expect(play.leftovers()).toBeUndefined();
});

test("a workspace that is archived already has its branch looked at all the same", async ({ paseo, play }) => {
  const [merged, unmerged] = [await play.startChild("sign-up"), await play.startChild("leave")];
  commit(merged.workspace.directory, "form.txt");
  commit(unmerged.workspace.directory, "leave.txt");
  git(play.root, "merge", "--quiet", "sign-up");
  for (const { agent, workspace } of [merged, unmerged]) {
    agent.endTurn();
    expect(await paseo.archiveWorkspace(workspace.id)).toMatchObject({ error: null });
  }
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["leave"] });
  expect(play.branches()).toEqual(["leave", "newsletter"]);
});

// The one that started a stopped agent hears of it, and goes on.
test("an agent that starts to work again is stopped again, and its files are committed", async ({ paseo, play }) => {
  const { agent, workspace } = await play.startChild("sign-up");
  write(workspace.directory, "form.txt");
  let times = 0;
  paseo.duringArchive = (_, moment) => {
    if (moment === "before deletion" || (times += 1) > 2) return;
    agent.startTurn();
    write(workspace.directory, `again-${times}.txt`);
  };
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  for (const file of ["form.txt", "again-1.txt", "again-2.txt"]) expect(play.read("sign-up", file)).toBe(text);
});

test("a workspace whose agent cannot be stopped stays", async ({ paseo, play }) => {
  const { agent, workspace } = await play.startChild("sign-up");
  paseo.afterCancel = () => agent.startTurn();
  await play.report();
  await expect
    .poll(play.leftovers)
    .toEqual({ workspaces: [{ directory: workspace.directory, why: "1 agents are still running" }], branches: [] });
  expect(paseo.workspaces).toContain(workspace);
});

// Paseo looks once more right before it deletes the folder.
test("files that appear at the last moment stay with their folder, which is named", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  paseo.duringArchive = ({ directory }, moment) => {
    if (moment === "before deletion") write(directory, "form.txt");
  };
  await play.report();
  const why = expect.stringContaining("left its folder behind");
  await expect.poll(play.leftovers).toEqual({ workspaces: [{ directory: workspace.directory, why }], branches: [] });
  expect(readFileSync(path.join(workspace.directory, "form.txt"), "utf8")).toBe(text);
});

// Whichever step it is in, and Paseo itself can stop too.
for (const [step, moment, call] of [
  ["before Paseo looks at a workspace", "before checks", 1],
  ["after its files were committed", "before checks", 2],
  ["before its folder is deleted", "before deletion", 1],
] as const) {
  test(`clearing that breaks off ${step} goes on when the plugin starts again`, async ({ paseo, play }) => {
    const { workspace } = await play.startChild("sign-up");
    write(workspace.directory, "form.txt");
    let calls = 0;
    let broken = false;
    paseo.duringArchive = (_, at) => {
      if (at !== moment || (calls += 1) !== call) return;
      broken = true;
      throw new Error("The daemon was stopped");
    };
    await play.report();
    await expect.poll(() => broken).toBe(true);
    await aMoment();
    // Nothing is lost at this point either.
    const file = path.join(workspace.directory, "form.txt");
    expect(readFileSync(file, "utf8")).toBe(text);

    await paseo.reloadPlugin();
    await expect.poll(() => paseo.workspaces).not.toContain(workspace);
    await expect.poll(play.leftovers).toMatchObject({ branches: ["sign-up"] });
    expect(play.read("sign-up", "form.txt")).toBe(text);
  });
}

test("a failed or stopped stage keeps everything", async ({ paseo, play }) => {
  const { agent, workspace } = await play.startChild("sign-up");
  write(workspace.directory, "form.txt");
  play.implement.endTurn({ kind: "failed", error: { message: "You've hit your limit" } });
  await aMoment();
  await play.implement.hear("Go on");
  play.implement.endTurn({ kind: "canceled", reason: "Interrupted" });
  await aMoment();
  expect(paseo.workspaces).toContain(workspace);
  expect(agent.snapshot.status).toBe("running");
  expect(git(workspace.directory, "status", "--porcelain")).toBe("?? form.txt\n");
  expect(play.leftovers()).toBeUndefined();
});

// The human can continue it.
test("stopping the run keeps every workspace as it is", async ({ paseo, workspaceId, play }) => {
  const { agent, workspace } = await play.startChild("sign-up");
  write(workspace.directory, "form.txt");
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => agent.isInTurn).toBe(false);
  await aMoment();
  expect(paseo.workspaces).toContain(workspace);
  expect(git(workspace.directory, "status", "--porcelain")).toBe("?? form.txt\n");
  expect(play.leftovers()).toBeUndefined();
});

test("a workspace of the human stays as it is, also when a child agent works in it", async ({ paseo, play }) => {
  const own = { ...paseo.addWorktree("wks_1", "own"), parentWorkspaceId: undefined };
  paseo.workspaces.splice(-1, 1, own);
  write(own.directory, "notes.txt");
  const agent = await play.implement.createChild({ title: "Look", provider: "fake/large", workspaceId: own.id });
  const { workspace } = await play.startChild("sign-up");
  await play.report();
  await expect.poll(() => paseo.workspaces).not.toContain(workspace);
  await expect.poll(play.branches).toEqual(["newsletter", "own"]);
  await aMoment();
  expect(paseo.workspaces).toContain(own);
  expect(agent.snapshot.status).toBe("running");
  expect(git(own.directory, "status", "--porcelain")).toBe("?? notes.txt\n");
  expect(play.branches()).toEqual(["newsletter", "own"]);
});

test("archiving the run's workspace clears every one, also those that a child agent created", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const { agent, workspace } = await play.startChild("sign-up");
  write(workspace.directory, "form.txt");
  const deeper = agent.createWorkspace("explore");
  await agent.createChild({ title: "Explore", provider: "fake/large", workspaceId: deeper.id });
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  await expect.poll(() => paseo.workspaces).toEqual([]);
  await expect.poll(play.branches).toEqual(["newsletter", "sign-up"]);
});

test("archiving the run's workspace warns of the agents elsewhere that it will stop", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const warnings = async () => {
    const { archivedAt, warnings: all = [] } = await paseo.archiveWorkspace(workspaceId);
    expect(archivedAt).toBeNull();
    return all.filter(({ code }) => code === "children.running").map(({ message }) => message);
  };
  // Paseo counts the agents in the workspace itself.
  await play.implement.createChild({ title: "Review", provider: "fake/large" });
  expect(await warnings()).toEqual([]);
  const { agent } = await play.startChild("sign-up");
  const { agent: other } = await play.startChild("leave");
  const two = "2 implementers of this run are still working in workspaces of their own and will be stopped.";
  await expect.poll(warnings).toEqual([two]);
  // It goes on once that is done.
  other.waitFor({ commands: 1 });
  other.endTurn();
  await expect.poll(warnings).toEqual([two]);
  other.waitFor({});
  await expect
    .poll(warnings)
    .toEqual(["1 implementer of this run is still working in a workspace of its own and will be stopped."]);
  agent.endTurn();
  await expect.poll(warnings).toEqual([]);
  expect(paseo.workspaces).toHaveLength(3);
});

// They have stopped, so archiving cuts nothing off.
test("a child agent at a usage limit is not in that warning, nor the one that waits for it", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const { agent } = await play.startChild("sign-up");
  const { agent: other } = await play.startChild("leave");
  const reviewer = await agent.createChild({ title: "Review", provider: "fake/large" });
  reviewer.endTurn({ kind: "failed", error: { message: "You've hit your limit", code: "rate_limit" } });
  agent.endTurn();
  const running = async () => {
    const { warnings = [] } = await paseo.archiveWorkspace(workspaceId);
    return warnings.filter(({ code }) => code === "children.running").map(({ message }) => message);
  };
  await expect
    .poll(running)
    .toEqual(["1 implementer of this run is still working in a workspace of its own and will be stopped."]);
  other.endTurn();
  await expect.poll(running).toEqual([]);
});

test.for(["Settle", "Review", "Merge"])(
  "a child agent under %s is an implementer in that warning too",
  async (stage, { paseo, workspaceId, play }) => {
    paseo.settings = settings({ default: fake }, stage === "Review" ? bothOn() : undefined);
    await play.startChild("sign-up");
    await play.report();
    let agent = await paseo.waitForAgent("Settle");
    if (stage === "Review") {
      await agent.callTool("deliverer_report", { pr });
      agent.endTurn();
      agent = await paseo.waitForAgent("Review");
    }
    if (stage === "Merge") agent = await startMerge(paseo);
    const { id } = agent.createWorkspace("no-double-sign-up");
    const implementer = { provider: "fake/large", settings: { modeId: "auto" } };
    await agent.createChild({ title: "Fix", ...implementer, workspaceId: id });
    const { warnings = [] } = await paseo.archiveWorkspace(workspaceId);
    expect(warnings.filter(({ code }) => code === "children.running")).toMatchObject([
      { message: "1 implementer of this run is still working in a workspace of its own and will be stopped." },
    ]);
  },
);

const STOPPED =
  "The user stopped this run and has now continued it. Carry on where you left off. A command that was cut off has to be started again.";
const textsOf = (agent: Agent) => agent.messages.map(({ text: sent }) => sent);

test("a restored run goes on without the agents whose workspaces are gone, and Implement hears of their branches once", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const own = paseo.workspace(workspaceId);
  const merged = await play.startChild("leave");
  merged.agent.endTurn();
  const { agent, workspace } = await play.startChild("sign-up");
  write(workspace.directory, "form.txt");
  const reviewer = await play.implement.createChild({ title: "Review", provider: "fake/large" });
  await paseo.archiveWorkspace(workspaceId, { force: true });
  paseo.restoreWorkspace(own);

  // Also while the workspaces are still being cleared.
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  const branches =
    "Some of your agents have lost their workspaces. Their work is on these branches: sign-up. Start new agents from them.";
  await expect
    .poll(() => textsOf(play.implement))
    .toEqual([`${STOPPED}\n\n${branches}\n\n${agentsContinue(reviewer)}`]);
  expect([agent, merged.agent, reviewer].map(textsOf)).toEqual([[], [], [STOPPED]]);
  expect(paseo.workspaces).toEqual([own]);

  play.implement.startTurn();
  const next = await play.startChild("sign-up-again");
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => [play.implement.isInTurn, next.agent.isInTurn]).toEqual([false, false]);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect
    .poll(() => textsOf(play.implement).slice(1))
    .toEqual([`${STOPPED}\n\n${agentsContinue(reviewer, next.agent)}`]);
  expect(textsOf(next.agent)).toEqual([STOPPED]);
});

test("Implement hears of every branch when the workspaces of several agents are gone", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const own = paseo.workspace(workspaceId);
  for (const branch of ["sign-up", "leave"]) {
    write((await play.startChild(branch)).workspace.directory, `${branch}.txt`);
  }
  await paseo.archiveWorkspace(workspaceId, { force: true });
  paseo.restoreWorkspace(own);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  const branches =
    "The workspaces of your agents are gone. Their work is on these branches: sign-up, leave. Start new agents from them.";
  await expect.poll(() => textsOf(play.implement)).toEqual([`${STOPPED}\n\n${branches}`]);
});

test("Implement hears of the branch whose workspace the human archived while the run was stopped", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const { workspace } = await play.startChild("sign-up");
  commit(workspace.directory, "form.txt");
  const other = await play.startChild("leave");
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
  expect((await paseo.archiveWorkspace(workspace.id)).error).toBeNull();
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  const branches =
    "Some of your agents have lost their workspaces. Their work is on these branches: sign-up. Start new agents from them.";
  await expect
    .poll(() => textsOf(play.implement))
    .toEqual([`${STOPPED}\n\n${branches}\n\n${agentsContinue(other.agent)}`]);
});

test("an agent whose workspace is gone without any work of its own is to be replaced too", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const own = paseo.workspace(workspaceId);
  await play.startChild("sign-up");
  await paseo.archiveWorkspace(workspaceId, { force: true });
  paseo.restoreWorkspace(own);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect
    .poll(() => textsOf(play.implement))
    .toEqual([
      `${STOPPED}\n\nThe workspaces of your agents are gone, and no work of theirs is left outside this branch. Start new agents.`,
    ]);
});

test("an agent whose workspace could not be cleared goes on in it", async ({ paseo, workspaceId, play }) => {
  const own = paseo.workspace(workspaceId);
  const { agent, workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--detach");
  write(workspace.directory, "form.txt");
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect
    .poll(play.leftovers)
    .toMatchObject({ workspaces: [{ why: expect.stringContaining("No branch is checked out in it.") }] });
  paseo.restoreWorkspace(own);

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => textsOf(play.implement)).toEqual([`${STOPPED}\n\n${agentsContinue(agent)}`]);
  expect(textsOf(agent)).toEqual([STOPPED]);
  expect(play.leftovers()?.workspaces ?? []).toEqual([]);
});

test("a workspace that Paseo failed to archive is not cleared under an agent that goes on in it", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const own = paseo.workspace(workspaceId);
  const { agent, workspace } = await play.startChild("sign-up");
  paseo.duringArchive = ({ id }) => {
    if (id === workspace.id) throw new Error("Paseo is busy");
  };
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(play.leftovers).toMatchObject({ workspaces: [{ why: "Paseo is busy" }] });
  paseo.restoreWorkspace(own);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => textsOf(agent)).toEqual([STOPPED]);

  paseo.duringArchive = undefined;
  await paseo.reloadPlugin();
  await aMoment();
  expect(paseo.workspaces).toContain(workspace);
});

test("a run is refused in a child workspace, with the run it belongs to", async ({ paseo, workspaceId, play }) => {
  paseo.workspace(workspaceId).name = "Newsletter";
  const { workspace } = await play.startChild("sign-up");
  const start = async () => (await paseo.plugin.call(startRunRpc, { workspaceId: workspace.id, work })).reasons;
  const refusal = {
    title: "This workspace belongs to the run “Newsletter”",
    detail: "Its child agents work here. New work needs a new workspace with the isolation “New worktree”.",
    inSettings: false,
    run: workspaceId,
  };
  expect(await start()).toEqual([refusal]);
  // It stays a child workspace for as long as it is there.
  write(workspace.directory, "form.txt");
  git(workspace.directory, "switch", "--quiet", "--detach");
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(play.leftovers).toBeDefined();
  expect((await start())[0]).toEqual({ ...refusal, title: `This workspace belongs to the run “${work}”` });
});

test("an agent that was stopped by the clearing is finished, and waits for nobody", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--detach");
  write(workspace.directory, "form.txt");
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await play.report();
  await expect.poll(play.leftovers).toBeDefined();
  await expect
    .poll(() => events.at(-1)?.run?.stages[4]?.agents[0]?.children)
    .toMatchObject([{ name: "sign-up", state: "finished" }]);
});

// The badge and the header button of a child workspace live on it.
test("the workspace list gets the child workspaces of every run", async ({ paseo, workspaceId, play }) => {
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  expect(events.at(-1)?.runs[0]).not.toHaveProperty("childWorkspaces");
  const { workspace } = await play.startChild("sign-up");
  await expect.poll(() => events.at(-1)?.runs).toMatchObject([{ workspaceId, childWorkspaces: [workspace.id] }]);
});

// Once a child workspace that had it checked out is gone, no worktree uses it.
test("the run's own branch is never deleted", async ({ paseo, workspaceId, play }) => {
  const { workspace } = await play.startChild("sign-up");
  git(play.root, "switch", "--quiet", "--detach");
  git(workspace.directory, "switch", "--quiet", "newsletter");
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(() => paseo.workspaces).toEqual([]);
  await expect.poll(play.branches).toEqual(["newsletter"]);
  await aMoment();
  expect(play.leftovers()).toBeUndefined();
});

// Paseo ends the turn without telling anybody. The human went on with an agent of the finished run.
test("an agent that is archived with the run's workspace doesn't go on running in a finished run", async ({
  paseo,
  workspaceId,
  play,
}) => {
  await play.report();
  const rollout = await finishRun(paseo);
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.summary).toBeTruthy();
  await rollout.hear("Try another form");
  const workspace = rollout.createWorkspace("sign-up");
  await rollout.createChild({ title: "Try it", provider: "fake/large", workspaceId: workspace.id });
  const children = () => events.at(-1)?.run?.stages[8]?.agents[0]?.children;
  await expect.poll(children).toMatchObject([{ state: "running" }]);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(children).toMatchObject([{ state: "finished" }]);
  await paseo.reloadPlugin();
  const again = paseo.plugin.watch(runSubscription, { workspaceId }).events[0];
  expect(again?.run?.stages[8]?.agents[0]?.children).toMatchObject([{ state: "finished" }]);
});

function initRepository(folder: string): void {
  mkdirSync(path.dirname(folder), { recursive: true });
  git(path.dirname(folder), "init", "--quiet", folder);
  git(folder, "config", "user.name", "Test");
  git(folder, "config", "user.email", "test@example.com");
}

test("a repository in an ignored folder stays, with its workspace", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  writeFileSync(path.join(workspace.directory, ".gitignore"), "build/\n");
  git(workspace.directory, "add", ".");
  git(workspace.directory, "commit", "--quiet", "--message", "Ignore the build");
  const inner = path.join(workspace.directory, "build/deep/library");
  initRepository(inner);
  commit(inner, "form.txt");
  await play.report();
  await expect
    .poll(play.leftovers)
    .toMatchObject({ workspaces: [{ why: expect.stringContaining("another repository inside") }] });
  expect(paseo.workspaces).toContain(workspace);
  expect(git(inner, "log", "--format=%s")).toBe("Add form.txt\n");
});

test("an unmerged branch is named, also when the agent has switched back from it", async ({ play }) => {
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--create", "side");
  commit(workspace.directory, "side.txt");
  git(workspace.directory, "switch", "--quiet", "sign-up");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["side"] });
  expect(play.branches()).toEqual(["newsletter", "side"]);
});

// Long before the child workspace.
function addOldBranch(root: string, branch: string): void {
  vi.stubEnv("GIT_COMMITTER_DATE", "2026-01-01T12:00:00Z");
  git(root, "branch", branch);
  vi.unstubAllEnvs();
}

test("a merged branch that was there before the workspace is not deleted", async ({ paseo, play }) => {
  for (const branch of ["idea", "plan", "draft"]) addOldBranch(play.root, branch);
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "idea");
  git(workspace.directory, "switch", "--quiet", "sign-up");
  // What Paseo's `checkout-branch` does.
  const existing = play.implement.createWorkspace("plan", { exists: true });
  await play.implement.createChild({ title: "Plan", provider: "fake/large", workspaceId: existing.id });
  await play.report();
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1"]);
  await aMoment();
  expect(play.branches()).toEqual(["draft", "idea", "newsletter", "plan"]);
  expect(play.leftovers()).toBeUndefined();
});

test("a branch of the human in a folder of the human is not deleted", async ({ paseo, workspaceId, play }) => {
  const own = path.join(paseo.dataDir, "own");
  git(play.root, "worktree", "add", "--quiet", "-b", "idea", own);
  paseo.workspaces.push({ id: "wks_own", directory: own, parentWorkspaceId: workspaceId });
  await play.implement.createChild({ title: "Look", provider: "fake/large", workspaceId: "wks_own" });
  git(own, "switch", "--quiet", "--create", "plan");
  await play.report();
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1"]);
  await aMoment();
  expect(play.branches()).toEqual(["idea", "newsletter", "plan"]);
});

test("a branch of the human that once had the name of a child's branch is not taken for that", async ({
  paseo,
  play,
}) => {
  addOldBranch(play.root, "sign-up");
  git(play.root, "branch", "--move", "sign-up", "idea");
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--create", "leave");
  git(workspace.directory, "branch", "--delete", "--force", "sign-up");
  await play.report();
  await expect.poll(() => paseo.workspaces).not.toContain(workspace);
  await expect.poll(play.branches).toEqual(["idea", "newsletter"]);
  await aMoment();
  expect(play.branches()).toEqual(["idea", "newsletter"]);
});

// Its folder is the human's too, so nothing is committed there, and the workspace goes only after the run's own.
test("a workspace in the run's own folder is only archived, and only with the run", async ({
  paseo,
  workspaceId,
  play,
}) => {
  paseo.workspaces.push({ id: "wks_2", directory: play.root, parentWorkspaceId: workspaceId, isWorktree: true });
  await play.implement.createChild({ title: "Look", provider: "fake/large", workspaceId: "wks_2" });
  await play.report();
  await aMoment();
  expect(play.leftovers()).toBeUndefined();
  expect(paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1", "wks_2"]);
  write(play.root, "notes.txt");
  await paseo.archiveWorkspace(workspaceId, { force: true });
  const why = "Files have uncommitted changes";
  await expect.poll(play.leftovers).toEqual({ workspaces: [{ directory: play.root, why }], branches: [] });
  expect(git(play.root, "status", "--porcelain")).toBe("?? notes.txt\n");
});

// Paseo deletes a worktree only with the last workspace in it.
test("a second workspace in the worktree of the run doesn't keep that once the run is archived", async ({ paseo }) => {
  const run = { ...paseo.addWorktree("wks_1", "sign-up"), parentWorkspaceId: undefined };
  paseo.workspaces.splice(-1, 1, run);
  await paseo.plugin.call(startRunRpc, { workspaceId: run.id, work });
  const refine = await paseo.waitForAgent("Refine");
  paseo.workspaces.push({ ...run, id: "wks_look", parentWorkspaceId: run.id });
  await refine.createChild({ title: "Look", provider: "fake/large", workspaceId: "wks_look" });
  await paseo.archiveWorkspace(run.id, { force: true });
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1"]);
  await expect.poll(() => existsSync(run.directory)).toBe(false);
});

const commitOf = (folder: string) => git(folder, "rev-parse", "HEAD").trim();

const ignoreBuild = (folder: string) => {
  writeFileSync(path.join(folder, ".gitignore"), "build/\n");
  git(folder, "add", ".");
  git(folder, "commit", "--quiet", "--message", "Ignore the build");
};

function cloneInto(inner: string, root: string): void {
  git(root, "clone", "--quiet", ".", inner);
  git(inner, "config", "user.name", "Test");
  git(inner, "config", "user.email", "test@example.com");
}

// Each with what it does to the folder `build/inner`. None of it can be seen in the status of the child workspace.
const innerWork: [string, (inner: string, root: string) => void][] = [
  [
    "a repository whose only commit has a tag",
    (inner) => {
      initRepository(inner);
      commit(inner, "form.txt");
      git(inner, "tag", "v1");
      const branch = git(inner, "symbolic-ref", "--short", "HEAD").trim();
      git(inner, "switch", "--quiet", "--detach");
      git(inner, "branch", "--delete", "--force", branch);
    },
  ],
  [
    "a bare repository without a remote",
    (inner, root) => {
      git(root, "clone", "--quiet", "--bare", ".", inner);
      git(inner, "remote", "remove", "origin");
    },
  ],
  [
    "a bare clone with a worktree",
    (inner, root) => {
      git(root, "clone", "--quiet", "--bare", ".", inner);
      git(inner, "worktree", "add", "--quiet", "-b", "inner", path.join(inner, "work"));
    },
  ],
  [
    "a clone with a commit that only a tag has",
    (inner, root) => {
      git(root, "tag", "v1.0.0");
      cloneInto(inner, root);
      git(inner, "switch", "--quiet", "--detach", "v1.0.0");
      commit(inner, "form.txt");
      git(inner, "tag", "v1.0.1");
    },
  ],
  [
    "a clone with a commit that was left without a branch",
    (inner, root) => {
      cloneInto(inner, root);
      const branch = git(inner, "symbolic-ref", "--short", "HEAD").trim();
      git(inner, "switch", "--quiet", "--detach");
      commit(inner, "form.txt");
      git(inner, "switch", "--quiet", branch);
    },
  ],
  [
    "a clone with a commit that was not pushed",
    (inner, root) => {
      cloneInto(inner, root);
      commit(inner, "form.txt");
      git(inner, "tag", "v1");
    },
  ],
  [
    "a worktree with uncommitted files",
    (inner, root) => {
      git(root, "worktree", "add", "--quiet", "-b", "inner", inner);
      write(inner, "form.txt");
    },
  ],
  [
    "a worktree of another repository whose commit is on no branch",
    (inner, root) => {
      git(root, "clone", "--quiet", ".", `${root}-other`);
      git(`${root}-other`, "worktree", "add", "--quiet", "--detach", inner);
      git(inner, "config", "user.name", "Test");
      git(inner, "config", "user.email", "test@example.com");
      commit(inner, "form.txt");
    },
  ],
];
for (const [what, make] of innerWork) {
  test(`a workspace stays because of ${what} in an ignored folder`, async ({ paseo, play }) => {
    const { workspace } = await play.startChild("sign-up");
    ignoreBuild(workspace.directory);
    make(path.join(workspace.directory, "build/inner"), workspace.directory);
    expect(git(workspace.directory, "status", "--porcelain")).toBe("");
    await play.report();
    await expect
      .poll(play.leftovers)
      .toMatchObject({ workspaces: [{ why: expect.stringContaining("another repository inside") }] });
    expect(paseo.workspaces).toContain(workspace);
    expect(existsSync(path.join(workspace.directory, "build/inner"))).toBe(true);
  });
}

// Such as a dependency that a build has fetched, and the worktree of an agent that has committed everything.
test("repositories in ignored folders that lose nothing don't keep a workspace", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  ignoreBuild(workspace.directory);
  const inner = (name: string) => path.join(workspace.directory, "build", name);
  git(workspace.directory, "tag", "v1");
  git(workspace.directory, "clone", "--quiet", play.root, inner("dependency"));
  // As Swift's package manager keeps its dependencies.
  git(workspace.directory, "clone", "--quiet", "--mirror", play.root, inner("mirror"));
  // One where an agent has changed its mind.
  cloneInto(inner("amended"), play.root);
  commit(inner("amended"), "form.txt");
  amend(inner("amended"), "list.txt");
  git(inner("amended"), "push", "--quiet", "origin", "HEAD:refs/heads/pushed");
  git(
    workspace.directory,
    "clone",
    "--quiet",
    "--branch",
    "v1",
    "--depth",
    "1",
    `file://${play.root}`,
    inner("tagged"),
  );
  git(workspace.directory, "worktree", "add", "--quiet", "-b", "inner", inner("worktree"), "newsletter");
  commit(inner("worktree"), "form.txt");
  git(inner("worktree"), "switch", "--quiet", "--detach");
  commit(inner("worktree"), "list.txt");
  const made = `detached-${commitOf(inner("worktree")).slice(0, 12)}`;
  await play.report();
  await expect
    .poll(play.leftovers)
    .toEqual({ workspaces: [], branches: expect.arrayContaining(["sign-up", "inner", made]) });
  expect(paseo.workspaces).not.toContain(workspace);
  expect(play.leftovers()?.branches).toHaveLength(3);
  expect(play.read("inner", "form.txt")).toBe(text);
});

// A repository on this machine with three commits, of which the second one is on no branch. Returns that one.
function makeLibrary(folder: string): string {
  initRepository(folder);
  commit(folder, "first.txt");
  git(folder, "switch", "--quiet", "--detach");
  commit(folder, "pinned.txt");
  const pinned = commitOf(folder);
  git(folder, "switch", "--quiet", "-");
  commit(folder, "third.txt");
  git(folder, "config", "uploadpack.allowAnySHA1InWant", "true");
  return pinned;
}

// Clones it into a workspace, as a submodule that is pinned to this commit.
function addSubmodule(workspace: string, library: string, pinned: string, ...depth: string[]): string {
  const inner = path.join(workspace, "library");
  git(workspace, "clone", "--quiet", ...depth, `file://${library}`, inner);
  git(inner, "fetch", "--quiet", ...depth, "origin", pinned);
  git(inner, "switch", "--quiet", "--detach", pinned);
  git(inner, "config", "user.name", "Test");
  git(inner, "config", "user.email", "test@example.com");
  git(workspace, "add", ".");
  git(workspace, "commit", "--quiet", "--message", "Use the library");
  return inner;
}

for (const [what, ...depth] of [["shallow", "--depth", "1"], ["whole"]] as const) {
  test(`a ${what} submodule on a commit that no branch of its remote has doesn't keep a workspace, until one is made there`, async ({
    paseo,
    play,
  }) => {
    const library = path.join(paseo.dataDir, "library");
    const pinned = makeLibrary(library);
    const [clean, changed] = [await play.startChild("sign-up"), await play.startChild("leave")];
    addSubmodule(clean.workspace.directory, library, pinned, ...depth);
    const inner = addSubmodule(changed.workspace.directory, library, pinned, ...depth);
    commit(inner, "form.txt");
    git(changed.workspace.directory, "commit", "--quiet", "--all", "--message", "Use another one");
    await play.report();
    const why = expect.stringContaining("another repository inside");
    await expect.poll(play.leftovers).toMatchObject({ workspaces: [{ directory: changed.workspace.directory, why }] });
    expect(paseo.workspaces).not.toContain(clean.workspace);
    expect(existsSync(clean.workspace.directory)).toBe(false);
  });
}

test("what only looks like a repository in an ignored folder doesn't keep a workspace", async ({ paseo, play }) => {
  const [clean, changed] = [await play.startChild("sign-up"), await play.startChild("leave")];
  for (const { workspace } of [clean, changed]) {
    ignoreBuild(workspace.directory);
    mkdirSync(path.join(workspace.directory, "build/data/empty/.git"), { recursive: true });
    writeFileSync(path.join(workspace.directory, "build/data/.git"), "");
  }
  // Below it, one can still be real.
  const inner = path.join(changed.workspace.directory, "build/data/library");
  initRepository(inner);
  commit(inner, "form.txt");
  await play.report();
  const why = expect.stringContaining("another repository inside");
  await expect.poll(play.leftovers).toMatchObject({ workspaces: [{ directory: changed.workspace.directory, why }] });
  expect(paseo.workspaces).not.toContain(clean.workspace);
});

test("a branch that keeps commits which were taken back is named, though it was never checked out", async ({
  play,
}) => {
  const { workspace } = await play.startChild("sign-up");
  commit(workspace.directory, "form.txt");
  git(workspace.directory, "branch", "backup");
  git(workspace.directory, "reset", "--quiet", "--hard", "newsletter");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["backup"] });
});

// Paseo asks the plugin nothing when an archive is forced.
test("a branch that an agent left is known also when its workspace is archived early", async ({ paseo, play }) => {
  const leave = async (branch: string) => {
    const child = await play.startChild(branch);
    git(child.workspace.directory, "switch", "--quiet", "--create", `${branch}-side`);
    commit(child.workspace.directory, `${branch}.txt`);
    git(child.workspace.directory, "switch", "--quiet", branch);
    return child;
  };
  const [ended, asked] = [await leave("sign-up"), await leave("leave")];
  ended.agent.endTurn();
  await aMoment();
  expect(await paseo.archiveWorkspace(asked.workspace.id)).toMatchObject({ archivedAt: null });
  for (const { workspace } of [ended, asked]) await paseo.archiveWorkspace(workspace.id, { force: true });
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up-side", "leave-side"] });
});

test("a branch of the human is named only if a child agent has committed to it", async ({ play }) => {
  for (const branch of ["idea", "main", "plan"]) {
    addOldBranch(play.root, branch);
    git(play.root, "switch", "--quiet", branch);
    commit(play.root, `${branch}.txt`);
  }
  git(play.root, "switch", "--quiet", "newsletter");
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "main");
  git(workspace.directory, "switch", "--quiet", "idea");
  commit(workspace.directory, "form.txt");
  git(workspace.directory, "switch", "--quiet", "sign-up");
  commit(workspace.directory, "sign-up.txt");
  git(play.root, "merge", "--quiet", "sign-up");
  // One that goes on from what the run has.
  git(play.root, "switch", "--quiet", "--create", "later");
  commit(play.root, "later.txt");
  git(play.root, "switch", "--quiet", "newsletter");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["idea"] });
  expect(play.branches()).toEqual(["idea", "later", "main", "newsletter", "plan"]);
});

// In another repository, the run's branch doesn't exist, so nothing there is merged into it.
test("a branch in a folder that was there before is named only if a child agent has committed to it", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const open = async (name: string, directory: string) => {
    paseo.workspaces.push({ id: `wks_${name}`, directory, parentWorkspaceId: workspaceId });
    return play.implement.createChild({ title: name, provider: "fake/large", workspaceId: `wks_${name}` });
  };
  const clone = (name: string) => {
    const folder = path.join(paseo.dataDir, name);
    initRepository(folder);
    vi.stubEnv("GIT_COMMITTER_DATE", "2026-01-01T12:00:00Z");
    commit(folder, "form.txt");
    git(folder, "branch", "--move", name);
    vi.unstubAllEnvs();
    return folder;
  };
  const own = path.join(paseo.dataDir, "own");
  addOldBranch(play.root, "main");
  git(play.root, "worktree", "add", "--quiet", own, "main");
  vi.stubEnv("GIT_COMMITTER_DATE", "2026-01-01T12:00:00Z");
  commit(own, "later.txt");
  vi.unstubAllEnvs();
  const [read, changed] = [clone("read"), clone("changed")];
  for (const [name, folder] of [
    ["read", read],
    ["changed", changed],
    ["own", own],
  ] as const) {
    await open(name, folder);
  }
  commit(changed, "list.txt");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["changed"] });
});

// Paseo counts it as its own worktree for each workspace in it.
test("a worktree of the human keeps its branches, and is not named", async ({ paseo, workspaceId, play }) => {
  vi.stubEnv("GIT_COMMITTER_DATE", "2026-01-01T12:00:00Z");
  const { directory } = paseo.addWorktree("wks_1", "idea");
  vi.unstubAllEnvs();
  const createdAt = new Date().toISOString();
  paseo.workspaces.push({ id: "wks_look", directory, parentWorkspaceId: workspaceId, isWorktree: true, createdAt });
  await play.implement.createChild({ title: "Look", provider: "fake/large", workspaceId: "wks_look" });
  git(directory, "switch", "--quiet", "--create", "plan");
  await play.report();
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1", "wks_idea"]);
  git(directory, "switch", "--quiet", "--detach");
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await aMoment();
  expect(play.branches()).toEqual(["idea", "newsletter", "plan"]);
  await expect.poll(play.leftovers).toBeUndefined();
});

test("a new branch with the name of one that is gone is not taken for that", async ({ paseo, play }) => {
  const children = [await play.startChild("sign-up"), await play.startChild("leave")];
  for (const { agent, workspace } of children) {
    agent.endTurn();
    await paseo.archiveWorkspace(workspace.id);
    git(play.root, "branch", "--delete", "--force", workspace.name ?? "");
  }
  vi.stubEnv("GIT_COMMITTER_DATE", "2036-01-01T12:00:00Z");
  git(play.root, "branch", "sign-up");
  git(play.root, "switch", "--quiet", "--create", "leave");
  vi.unstubAllEnvs();
  commit(play.root, "leave.txt");
  git(play.root, "switch", "--quiet", "newsletter");
  await play.report();
  await aMoment();
  expect(play.branches()).toEqual(["leave", "newsletter", "sign-up"]);
  expect(play.leftovers()).toBeUndefined();
});

test("a branch of the human that took the name of a child's is not deleted once an agent has looked at it", async ({
  paseo,
  play,
}) => {
  const { agent, workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--create", "leave");
  git(workspace.directory, "branch", "--delete", "--force", "sign-up");
  vi.stubEnv("GIT_COMMITTER_DATE", "2036-01-01T12:00:00Z");
  git(play.root, "branch", "sign-up");
  vi.unstubAllEnvs();
  git(workspace.directory, "switch", "--quiet", "sign-up");
  agent.endTurn();
  await aMoment();
  git(workspace.directory, "switch", "--quiet", "leave");
  await play.report();
  await expect.poll(() => paseo.workspaces).not.toContain(workspace);
  await expect.poll(play.branches).toEqual(["newsletter", "sign-up"]);
  await aMoment();
  expect(play.branches()).toEqual(["newsletter", "sign-up"]);
});

// Git drops that after some months.
test("a branch is not deleted when Git no longer knows how it began", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  git(play.root, "reflog", "expire", "--expire=all", "refs/heads/sign-up");
  await play.report();
  await expect.poll(() => paseo.workspaces).not.toContain(workspace);
  await aMoment();
  expect(play.branches()).toEqual(["newsletter", "sign-up"]);
});

test("the run's branch is found again after it was renamed, and not mistaken for another", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const [merged, unmerged] = [await play.startChild("sign-up"), await play.startChild("leave")];
  for (const { agent, workspace } of [merged, unmerged]) {
    commit(workspace.directory, `${workspace.name}.txt`);
    agent.endTurn();
  }
  git(play.root, "merge", "--quiet", "sign-up");
  let isRenamed = false;
  paseo.duringArchive = () => {
    if (!isRenamed) git(play.root, "branch", "--move", "newsletter", "mail");
    isRenamed = true;
  };
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["leave"] });
  expect(play.branches()).toEqual(["leave", "mail"]);

  // The human's `idea` had the name of the run's branch once, and has everything of `leave`.
  git(play.root, "branch", "newsletter", "leave");
  git(play.root, "branch", "--move", "newsletter", "idea");
  git(play.root, "switch", "--quiet", "--detach");
  git(play.root, "branch", "--delete", "--force", "mail");
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await aMoment();
  expect(play.branches()).toEqual(["idea", "leave"]);
});

test("a child agent in the run's own workspace has finished once it is archived with the run", async ({
  paseo,
  workspaceId,
  play,
}) => {
  await play.implement.createChild({ title: "Look", provider: "fake/large" });
  await play.report();
  await finishRun(paseo);
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const children = () => events.at(-1)?.run?.stages[4]?.agents[0]?.children;
  await expect.poll(children).toMatchObject([{ state: "running" }]);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(children).toMatchObject([{ state: "finished" }]);
});

const amend = (folder: string, file: string) => {
  write(folder, file);
  git(folder, "add", ".");
  git(folder, "commit", "--quiet", "--amend", "--message", `Change ${file}`);
};

// Its reflog would be gone with the workspace.
test("commits that were made without a branch get one", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  const { directory } = workspace;
  git(directory, "switch", "--quiet", "--detach");
  commit(directory, "form.txt");
  commit(directory, "list.txt");
  const first = commitOf(directory);
  git(directory, "switch", "--quiet", "--detach", "newsletter");
  commit(directory, "map.txt");
  const second = commitOf(directory);
  git(directory, "switch", "--quiet", "sign-up");
  await play.report();
  await expect
    .poll(play.leftovers)
    .toMatchObject({ workspaces: [], branches: [expect.any(String), expect.any(String)] });
  expect(paseo.workspaces).not.toContain(workspace);
  const names = play.leftovers()?.branches ?? [];
  expect(names.map((name) => git(play.root, "rev-parse", name).trim()).toSorted()).toEqual([first, second].toSorted());
  expect(play.branches()).toEqual(["newsletter", ...names].toSorted());

  // Like any other branch, it is gone once it is merged.
  git(play.root, "merge", "--quiet", ...names);
  await paseo.archiveWorkspace("wks_1", { force: true });
  await expect.poll(play.leftovers).toBeUndefined();
  expect(play.branches()).toEqual(["newsletter"]);
});

test("a workspace that is on such a commit is cleared too", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--detach");
  commit(workspace.directory, "form.txt");
  const made = commitOf(workspace.directory);
  await play.report();
  await expect.poll(play.leftovers).toMatchObject({ workspaces: [], branches: [expect.any(String)] });
  expect(paseo.workspaces).not.toContain(workspace);
  expect(git(play.root, "rev-parse", play.leftovers()?.branches[0] ?? "").trim()).toBe(made);
});

// Amended, rebased in three ways, reset, and a commit from elsewhere that the agent only looked at.
test("commits that were replaced on a branch get none", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  const { directory } = workspace;
  commit(directory, "form.txt");
  commit(directory, "list.txt");
  amend(directory, "map.txt");
  commit(play.root, "first.txt");
  git(directory, "rebase", "--quiet", "newsletter");
  vi.stubEnv("GIT_SEQUENCE_EDITOR", "sed -i 1s/pick/edit/");
  git(directory, "rebase", "--quiet", "--interactive", "newsletter");
  amend(directory, "changed.txt");
  git(directory, "rebase", "--continue");
  vi.unstubAllEnvs();
  commit(play.root, "second.txt");
  git(directory, "rebase", "--quiet", "newsletter");
  git(play.root, "switch", "--quiet", "--create", "idea");
  writeFileSync(path.join(play.root, "later.txt"), "Another one\n");
  git(play.root, "add", ".");
  git(play.root, "commit", "--quiet", "--message", "Add another one");
  git(play.root, "switch", "--quiet", "newsletter");
  commit(directory, "later.txt");
  expect(() => git(directory, "rebase", "--quiet", "idea")).toThrow();
  git(directory, "rebase", "--abort");
  commit(directory, "wrong.txt");
  git(directory, "reset", "--quiet", "--hard", "HEAD~1");
  git(directory, "switch", "--quiet", "--detach", git(directory, "commit-tree", "-m", "Look", "HEAD^{tree}").trim());
  git(directory, "switch", "--quiet", "sign-up");
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(paseo.workspaces).not.toContain(workspace);
  expect(play.branches()).toEqual(["idea", "newsletter", "sign-up"]);
});

test("of commits without a branch, one that an amend replaced gets none, unless it was gone back to", async ({
  play,
}) => {
  const { workspace } = await play.startChild("sign-up");
  const { directory } = workspace;
  git(directory, "switch", "--quiet", "--detach");
  commit(directory, "form.txt");
  amend(directory, "list.txt");
  const amended = commitOf(directory);
  git(directory, "switch", "--quiet", "--detach", "newsletter");
  commit(directory, "map.txt");
  const kept = commitOf(directory);
  amend(directory, "wrong.txt");
  const wrong = commitOf(directory);
  git(directory, "reset", "--quiet", "--hard", kept);
  git(directory, "switch", "--quiet", "sign-up");
  await play.report();
  await expect.poll(play.leftovers).toMatchObject({ branches: { length: 3 } });
  const commits = play.leftovers()?.branches.map((name) => git(play.root, "rev-parse", name).trim());
  expect(commits?.toSorted()).toEqual([amended, kept, wrong].toSorted());
});

// Only a rebase made it, and its conflicts may have been resolved by hand.
test("what a rebase without a branch left behind gets one", async ({ play }) => {
  const { workspace } = await play.startChild("sign-up");
  const { directory } = workspace;
  git(directory, "switch", "--quiet", "--detach");
  commit(directory, "form.txt");
  commit(play.root, "first.txt");
  git(directory, "rebase", "--quiet", "newsletter");
  const rebased = commitOf(directory);
  git(directory, "switch", "--quiet", "sign-up");
  await play.report();
  await expect.poll(play.leftovers).toBeDefined();
  const commits = play.leftovers()?.branches.map((name) => git(play.root, "rev-parse", name).trim());
  expect(commits).toContain(rebased);
});

test("a workspace stays when such a commit cannot get a branch", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  const { directory } = workspace;
  git(directory, "switch", "--quiet", "--detach");
  commit(directory, "form.txt");
  const made = commitOf(directory);
  git(directory, "switch", "--quiet", "sign-up");
  const hook = path.join(play.root, ".git/hooks/reference-transaction");
  writeFileSync(hook, "#!/bin/sh\necho 'No new branches' >&2\nexit 1\n", { mode: 0o755 });
  await play.report();
  const why = expect.stringMatching(/^A commit that is on no branch could not get one\. .*No new branches/s);
  await expect.poll(play.leftovers).toEqual({ workspaces: [{ directory, why }], branches: [] });
  expect(paseo.workspaces).toContain(workspace);
  expect(git(directory, "reflog", "--format=%H")).toContain(made);
});

// Paseo asks the plugin the same when somebody only looks at what archiving would do.
test("archiving a child workspace by hand warns of commits that would be lost, and changes nothing", async ({
  paseo,
  play,
}) => {
  const { agent, workspace } = await play.startChild("sign-up");
  const { directory } = workspace;
  git(directory, "switch", "--quiet", "--detach");
  commit(directory, "form.txt");
  const made = commitOf(directory);
  git(directory, "switch", "--quiet", "sign-up");
  agent.endTurn();
  expect(await paseo.archiveWorkspace(workspace.id)).toMatchObject({
    archivedAt: null,
    warnings: [{ code: "commits.on_no_branch", message: expect.stringContaining(made.slice(0, 12)) }],
  });
  expect(play.branches()).toEqual(["newsletter", "sign-up"]);
  git(directory, "branch", "form", made);
  expect(await paseo.archiveWorkspace(workspace.id)).toMatchObject({ error: null });
});

test("archiving a child workspace by hand warns of a repository inside with work of its own", async ({
  paseo,
  play,
}) => {
  const { agent, workspace } = await play.startChild("sign-up");
  ignoreBuild(workspace.directory);
  const inner = path.join(workspace.directory, "build/library");
  initRepository(inner);
  commit(inner, "form.txt");
  agent.endTurn();
  expect(await paseo.archiveWorkspace(workspace.id)).toMatchObject({
    archivedAt: null,
    warnings: [{ code: "work.not_saved", message: expect.stringContaining("another repository inside") }],
  });
  rmSync(inner, { recursive: true });
  expect(await paseo.archiveWorkspace(workspace.id)).toMatchObject({ error: null });
});

test("a new worktree of the human keeps its branches too, and gets none for the commits in it", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const own = paseo.addWorktree("wks_1", "idea");
  delete own.parentWorkspaceId;
  const { directory, createdAt } = own;
  git(directory, "switch", "--quiet", "--create", "plan");
  git(directory, "switch", "--quiet", "--detach");
  commit(directory, "notes.txt");
  const look = { id: "wks_look", directory, parentWorkspaceId: workspaceId, isWorktree: true };
  paseo.workspaces.push({ ...look, createdAt: new Date(Date.parse(createdAt ?? "") + 1000).toISOString() });
  await play.implement.createChild({ title: "Look", provider: "fake/large", workspaceId: "wks_look" });
  git(directory, "switch", "--quiet", "newsletter", "--detach");
  await play.report();
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1", "wks_idea"]);
  await aMoment();
  expect(play.branches()).toEqual(["idea", "newsletter", "plan"]);
  expect(play.leftovers()).toBeUndefined();
});

test("a branch that a child agent has only looked at is not named, wherever it was at the end", async ({ play }) => {
  git(play.root, "switch", "--quiet", "--create", "idea");
  commit(play.root, "idea.txt");
  git(play.root, "switch", "--quiet", "newsletter");
  const [back, stays] = [await play.startChild("sign-up"), await play.startChild("leave")];
  // What `git switch` does with a branch that only the remote has.
  git(back.workspace.directory, "switch", "--quiet", "--create", "look", "idea");
  git(back.workspace.directory, "switch", "--quiet", "sign-up");
  git(stays.workspace.directory, "switch", "--quiet", "--create", "read", "idea");
  await play.report();
  await expect.poll(play.branches).toEqual(["idea", "look", "newsletter", "read"]);
  await aMoment();
  expect(play.leftovers()).toBeUndefined();
});

test("a workspace whose project folder was renamed is still looked at", async ({ paseo, play }) => {
  commit(play.root, "packages/app/form.txt");
  const workspace = play.implement.createWorkspace("sign-up");
  const root = workspace.directory;
  Object.assign(workspace, { root, directory: path.join(root, "packages/app") });
  const agent = await play.implement.createChild({
    title: "Sign up",
    provider: "fake/large",
    workspaceId: workspace.id,
  });
  git(root, "mv", "packages/app", "packages/web");
  git(root, "commit", "--quiet", "--message", "Rename the package");
  git(root, "switch", "--quiet", "--detach");
  commit(root, "list.txt");
  git(root, "switch", "--quiet", "sign-up");
  agent.endTurn();
  expect(await paseo.archiveWorkspace(workspace.id)).toMatchObject({ warnings: [{ code: "commits.on_no_branch" }] });
  await play.report();
  await expect.poll(play.leftovers).toMatchObject({ workspaces: [], branches: { length: 2 } });
  expect(existsSync(root)).toBe(false);
});

test("the branches of worktrees inside a workspace are known also when an agent archives that", async ({
  paseo,
  play,
}) => {
  const { agent, workspace } = await play.startChild("sign-up");
  ignoreBuild(workspace.directory);
  for (const branch of ["part", "merged"]) {
    const inner = path.join(workspace.directory, "build", branch);
    git(workspace.directory, "worktree", "add", "--quiet", "-b", branch, inner);
    commit(inner, `${branch}.txt`);
  }
  git(play.root, "merge", "--quiet", "merged");
  agent.endTurn();
  expect(await paseo.archiveWorkspace(workspace.id)).toMatchObject({ error: null });
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["part"] });
  expect(play.branches()).toEqual(["newsletter", "part"]);
});

const privateConfig = '{ "worktree": { "teardown": "docker compose down" } }\n';

// Gives the project a private `paseo.json`, and returns an implementer in a worktree with Paseo's copy of it.
async function startWithConfig(play: Play, branch: string): Promise<Child> {
  const child = await play.startChild(branch);
  for (const folder of [play.root, child.workspace.directory]) {
    writeFileSync(path.join(folder, "paseo.json"), privateConfig);
  }
  return child;
}

// The first report is refused because of the file in the run's own folder.
async function reportWithConfig(play: Play): Promise<void> {
  await play.implement.callTool("deliverer_report", { pr });
  await play.report();
}

const filesOn = (play: Play, branch: string) =>
  git(play.root, "ls-tree", "-r", "--name-only", branch).trim().split("\n");

// Paseo goes on with the teardown commands, and then finds the copy committed or not.
test("a stop of the plugin in the middle of an archive keeps neither the folder nor the private file", async ({
  paseo,
  workspaceId,
  play,
}) => {
  const { workspace } = await startWithConfig(play, "sign-up");
  commit(workspace.directory, "form.txt");
  git(workspace.directory, "rm", "--quiet", "--cached", "paseo.json");
  git(workspace.directory, "commit", "--quiet", "--amend", "--no-edit");
  let deleteIt = () => {};
  paseo.teardownTakes = new Promise((resolve) => (deleteIt = resolve));
  await reportWithConfig(play);
  await expect.poll(() => paseo.workspaces).not.toContain(workspace);
  await paseo.reloadPlugin();
  await aMoment();
  expect(play.leftovers()).toBeUndefined();
  deleteIt();
  await expect.poll(() => existsSync(workspace.directory)).toBe(false);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(filesOn(play, "sign-up")).toEqual(["form.txt"]);
});

test("the Run tab says why Paseo left a folder behind", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  paseo.teardownFails = "Worktree teardown command failed: docker compose down";
  await play.report();
  const why = `Paseo archived it, but left its folder behind. ${paseo.teardownFails}`;
  await expect.poll(play.leftovers).toEqual({ workspaces: [{ directory: workspace.directory, why }], branches: [] });
});

for (const [what, isLeft] of [
  ["is deleted a while after the archive is not named", false],
  ["is still there long after the archive is named", true],
] as const) {
  test(`a folder that ${what}`, async ({ paseo, play }) => {
    const { agent, workspace } = await play.startChild("sign-up");
    commit(workspace.directory, "form.txt");
    git(play.root, "merge", "--quiet", "sign-up");
    agent.endTurn();
    if (isLeft) paseo.teardownFails = "docker compose down";
    let deleteIt = () => {};
    paseo.teardownTakes = new Promise((resolve) => (deleteIt = resolve));
    const archived = paseo.archiveWorkspace(workspace.id);
    await expect.poll(() => paseo.workspaces).not.toContain(workspace);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    try {
      await play.report();
      await aMoment();
      expect(play.leftovers()).toBeUndefined();
      deleteIt();
      await archived;
      await vi.advanceTimersByTimeAsync(100_000);
      const why = "Paseo archived it, but left its folder behind.";
      const workspaces = [{ directory: workspace.directory, why }];
      await expect.poll(play.leftovers).toEqual(isLeft ? { workspaces, branches: [] } : undefined);
      await expect.poll(play.branches).toEqual(isLeft ? ["newsletter", "sign-up"] : ["newsletter"]);
    } finally {
      vi.useRealTimers();
    }
  });
}

test("a branch that the plugin made is deleted once it is merged, also if a file was uncommitted beside it", async ({
  paseo,
  play,
}) => {
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--detach");
  commit(workspace.directory, "form.txt");
  git(workspace.directory, "switch", "--quiet", "sign-up");
  write(workspace.directory, "list.txt");
  await play.report();
  await expect.poll(play.leftovers).toMatchObject({ workspaces: [], branches: { length: 2 } });
  git(play.root, "merge", "--quiet", ...(play.leftovers()?.branches ?? []));
  await startPr(paseo);
  await expect.poll(play.branches).toEqual(["newsletter"]);
  await expect.poll(play.leftovers).toBeUndefined();
});

// Opens a second workspace in the same folder, with the isolation `local`.
async function openBeside(paseo: Paseo, { agent, workspace }: Child): Promise<void> {
  const createdAt = new Date(Date.parse(workspace.createdAt ?? "") + 1000).toISOString();
  paseo.workspaces.push({ ...workspace, id: "wks_beside", parentWorkspaceId: workspace.id, createdAt });
  await agent.createChild({ title: "Look", provider: "fake/large", workspaceId: "wks_beside" });
}

test("two workspaces in one folder are both cleared when its commit is on no branch", async ({ paseo, play }) => {
  const child = await play.startChild("sign-up");
  await openBeside(paseo, child);
  git(child.workspace.directory, "switch", "--quiet", "--detach");
  commit(child.workspace.directory, "form.txt");
  const made = `detached-${commitOf(child.workspace.directory).slice(0, 12)}`;
  await play.report();
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: [made] });
  expect(paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1"]);
  expect(existsSync(child.workspace.directory)).toBe(false);
});

test("the merged branch of a folder that two workspaces share is deleted", async ({ paseo, play }) => {
  const child = await play.startChild("sign-up");
  await openBeside(paseo, child);
  commit(child.workspace.directory, "form.txt");
  git(play.root, "merge", "--quiet", "sign-up");
  await play.report();
  await expect.poll(play.branches).toEqual(["newsletter"]);
  expect(play.leftovers()).toBeUndefined();
});

for (const [what, prepare] of [
  ["when no branch is checked out", ({ directory }) => git(directory, "switch", "--quiet", "--detach")],
  ["when an agent has staged it", ({ directory }) => git(directory, "add", "--all")],
  [
    "whatever hooks and signing the repository has",
    ({ directory }) => {
      const hooks = path.join(git(directory, "rev-parse", "--git-common-dir").trim(), "hooks");
      for (const hook of ["prepare-commit-msg", "post-commit"]) {
        writeFileSync(path.join(hooks, hook), `#!/bin/sh\ntouch "${directory}/${hook}"\nexit 1\n`, { mode: 0o755 });
      }
      git(directory, "config", "commit.gpgSign", "true");
      git(directory, "config", "gpg.program", "false");
    },
  ],
] as [string, (workspace: Workspace) => void][]) {
  test(`Paseo's own copy of paseo.json doesn't keep a workspace, ${what}`, async ({ paseo, play }) => {
    const { workspace } = await play.startChild("sign-up");
    commit(workspace.directory, "form.txt");
    git(play.root, "merge", "--quiet", "sign-up");
    for (const folder of [play.root, workspace.directory]) {
      writeFileSync(path.join(folder, "paseo.json"), privateConfig);
    }
    prepare(workspace);
    await reportWithConfig(play);
    await expect.poll(play.branches).toEqual(["newsletter"]);
    expect(paseo.workspaces).not.toContain(workspace);
    expect(existsSync(workspace.directory)).toBe(false);
    expect(play.leftovers()).toBeUndefined();
  });
}

// Also of a commit that is only made because other files are uncommitted.
test("a staged copy of paseo.json is not committed with the work", async ({ play }) => {
  const { workspace } = await startWithConfig(play, "sign-up");
  write(workspace.directory, "form.txt");
  git(workspace.directory, "add", "--all");
  await reportWithConfig(play);
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(filesOn(play, "sign-up")).toEqual(["form.txt"]);
});

test("the private paseo.json stays off the branch when files appear while the workspace is cleared", async ({
  paseo,
  play,
}) => {
  const { workspace } = await startWithConfig(play, "sign-up");
  let times = 0;
  paseo.duringArchive = ({ directory }, moment) => {
    if (moment === "before checks" && (times += 1) < 4) write(directory, `form-${times}.txt`);
  };
  await reportWithConfig(play);
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(paseo.workspaces).not.toContain(workspace);
  expect(filesOn(play, "sign-up")).toEqual(["form-1.txt", "form-2.txt", "form-3.txt"]);
});

// The commit of the copy is on no branch then, and must not get one when the plugin is back.
test("the private paseo.json gets into no branch when the plugin stops while Paseo refuses the archive", async ({
  paseo,
  play,
}) => {
  const { workspace } = await startWithConfig(play, "sign-up");
  git(workspace.directory, "switch", "--quiet", "--detach");
  let reloaded: Promise<unknown> | undefined;
  paseo.duringArchive = ({ directory }, moment) => {
    if (reloaded || moment !== "before checks" || git(directory, "status", "--porcelain") !== "") return;
    write(directory, "form.txt");
    reloaded = paseo.reloadPlugin();
  };
  await reportWithConfig(play);
  await expect.poll(() => reloaded !== undefined).toBe(true);
  await reloaded;
  const why = "Its uncommitted files could not be committed. No branch is checked out in it.";
  await expect.poll(play.leftovers).toMatchObject({ workspaces: [{ why }], branches: [] });
  // Its own branch goes, because it holds nothing.
  await expect.poll(play.branches).toEqual(["newsletter"]);
  expect(git(workspace.directory, "ls-files", "paseo.json")).toBe("");
});

// Such as one that hears that another one was stopped.
test("the private paseo.json stays off the branch when a woken agent commits meanwhile", async ({ paseo, play }) => {
  const { agent, workspace } = await startWithConfig(play, "sign-up");
  let times = 0;
  paseo.afterCancel = () => {
    if ((times += 1) === 1) return agent.startTurn();
    write(workspace.directory, "form.txt");
    git(workspace.directory, "add", "form.txt");
    git(workspace.directory, "commit", "--quiet", "--message", "Add the form");
  };
  await reportWithConfig(play);
  await expect.poll(play.leftovers).toEqual({ workspaces: [], branches: ["sign-up"] });
  expect(filesOn(play, "sign-up")).toEqual(["form.txt"]);
});

test("what is left is looked at again when the Run tab of a finished run is opened", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  commit(workspace.directory, "form.txt");
  write(workspace.directory, "list.txt");
  const hook = path.join(play.root, ".git/hooks/pre-commit");
  writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await play.report();
  await finishRun(paseo);
  await expect.poll(play.leftovers).toMatchObject({ workspaces: { length: 1 }, branches: ["sign-up"] });
  await aMoment();

  rmSync(hook);
  git(workspace.directory, "add", ".");
  git(workspace.directory, "commit", "--quiet", "--message", "Add the list");
  git(play.root, "merge", "--quiet", "sign-up");
  await paseo.archiveWorkspace(workspace.id);
  await expect.poll(play.leftovers).toBeUndefined();
  expect(play.branches()).toEqual(["newsletter"]);
});

test("of what a commit hook prints, only the end is shown", async ({ play }) => {
  const { workspace } = await play.startChild("sign-up");
  write(workspace.directory, "form.txt");
  const hook = path.join(play.root, ".git/hooks/pre-commit");
  writeFileSync(hook, "#!/bin/sh\nseq 30000 >&2\necho 'Found 30000 errors' >&2\nexit 1\n", { mode: 0o755 });
  await play.report();
  await expect.poll(play.leftovers).toBeDefined();
  const why = play.leftovers()?.workspaces[0]?.why ?? "";
  expect(why).toMatch(/^Its uncommitted files could not be committed\. … .*Found 30000 errors$/s);
  expect(why.length).toBeLessThan(2100);
});

// Puts a program in Git's place that first runs this, with the arguments of the call.
function standBeforeGit(paseo: Paseo, script: string): void {
  const bin = path.join(paseo.dataDir, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\nPATH="\${PATH#*:}"\n${script}\nexec git "$@"\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
}

test("the remote is asked for its default branch once, however many branches are merged", async ({ paseo, play }) => {
  git(play.root, "remote", "add", "origin", path.join(play.root, "../nowhere.git"));
  for (const branch of ["sign-up", "leave"]) {
    commit((await play.startChild(branch)).workspace.directory, `${branch}.txt`);
    git(play.root, "merge", "--quiet", branch);
  }
  const calls = path.join(paseo.dataDir, "calls");
  standBeforeGit(paseo, `case "$*" in *ls-remote*) echo asked >> "${calls}";; esac`);
  try {
    // Not to be counted with what the report itself asks.
    await play.report();
    await expect.poll(play.branches).toEqual(["newsletter"]);
  } finally {
    vi.unstubAllEnvs();
  }
  expect(readFileSync(calls, "utf8")).toBe("asked\n");
});

test("a merged branch that Git cannot delete at the moment is not named as unmerged", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  commit(workspace.directory, "form.txt");
  git(play.root, "merge", "--quiet", "sign-up");
  const lock = path.join(play.root, ".git/packed-refs.lock");
  paseo.duringArchive = (_, moment) => {
    if (moment === "before deletion") writeFileSync(lock, "");
  };
  await play.report();
  await expect.poll(() => existsSync(lock)).toBe(true);
  // Git itself waits a second for the lock.
  await new Promise((resolve) => setTimeout(resolve, 2500));
  expect(play.branches()).toEqual(["newsletter", "sign-up"]);
  expect(play.leftovers()).toBeUndefined();
});

test("an ignored folder that disappears in the middle of the check doesn't stop it", async ({ paseo, play }) => {
  const { agent, workspace } = await play.startChild("sign-up");
  ignoreBuild(workspace.directory);
  const build = path.join(workspace.directory, "build");
  for (const name of ["a", "m", "z"]) mkdirSync(path.join(build, name), { recursive: true });
  // So that Git is asked about it once the folders beside it are listed.
  writeFileSync(path.join(build, "m/.git"), "");
  agent.endTurn();
  standBeforeGit(paseo, `case "$*" in *--resolve-git-dir*) rm -rf "${build}/a" "${build}/z";; esac`);
  try {
    expect(await paseo.archiveWorkspace(workspace.id)).toMatchObject({ error: null });
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a workspace that Git could not look at says so, and is cleared the next time", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  standBeforeGit(paseo, 'case "$*" in *--ignore-submodules=none*) echo "fatal: index is busy" >&2; exit 128;; esac');
  try {
    await play.report();
    const why = "fatal: index is busy";
    await expect.poll(play.leftovers).toEqual({ workspaces: [{ directory: workspace.directory, why }], branches: [] });
  } finally {
    vi.unstubAllEnvs();
  }
  await startPr(paseo);
  await expect.poll(play.leftovers).toBeUndefined();
  expect(paseo.workspaces).not.toContain(workspace);
  await expect.poll(play.branches).toEqual(["newsletter"]);
});

test("a workspace that ends on a commit of the remote is cleared", async ({ paseo, play }) => {
  const later = git(play.root, "commit-tree", "-p", "HEAD", "-m", "Later", "HEAD^{tree}").trim();
  git(play.root, "update-ref", "refs/remotes/origin/main", later);
  const [byHand, cleared] = [await play.startChild("sign-up"), await play.startChild("leave")];
  for (const { agent, workspace } of [byHand, cleared]) {
    git(workspace.directory, "switch", "--quiet", "--detach", "origin/main");
    agent.endTurn();
  }
  expect(await paseo.archiveWorkspace(byHand.workspace.id)).toMatchObject({ error: null });
  await play.report();
  await expect.poll(() => paseo.workspaces.map(({ id }) => id)).toEqual(["wks_1"]);
  await expect.poll(play.branches).toEqual(["newsletter"]);
  expect(play.leftovers()).toBeUndefined();
});
