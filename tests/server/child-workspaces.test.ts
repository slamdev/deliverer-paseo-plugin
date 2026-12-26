import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { allRunsSubscription, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import type { Workspace } from "./stand-in/paseo";
import { commit, expect, git, test as base, write } from "./test";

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
    await paseo.plugin.call(startRunRpc, { workspaceId, route: "simple", work });
    let implement = await paseo.waitForAgent("Refine");
    const reports = [
      ["Spec", { briefing: `${forge}/issues/1` }],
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

// Paseo itself would delete the folder: all of it is committed.
test("a workspace whose commits belong to no branch stays", async ({ paseo, play }) => {
  const { workspace } = await play.startChild("sign-up");
  git(workspace.directory, "switch", "--quiet", "--detach");
  commit(workspace.directory, "form.txt");
  await play.report();
  await expect
    .poll(play.leftovers)
    .toEqual({ workspaces: [{ directory: workspace.directory, why: NO_BRANCH }], branches: [] });
  expect(paseo.workspaces).toContain(workspace);
  expect(existsSync(path.join(workspace.directory, "form.txt"))).toBe(true);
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
  agent.endTurn();
  await paseo.archiveWorkspace(workspace.id);
  commit(play.root, "form.txt");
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

test("a run is refused in a child workspace, with the run it belongs to", async ({ paseo, workspaceId, play }) => {
  paseo.workspace(workspaceId).name = "Newsletter";
  const { workspace } = await play.startChild("sign-up");
  const start = async () =>
    (await paseo.plugin.call(startRunRpc, { workspaceId: workspace.id, route: "simple", work })).reasons;
  const refusal = {
    title: "This workspace belongs to the run “Newsletter”",
    detail: "Its child agents work here. New work needs a new workspace.",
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
  commit(workspace.directory, "form.txt");
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await play.report();
  await expect.poll(play.leftovers).toBeDefined();
  await expect
    .poll(() => events.at(-1)?.run?.stages[3]?.agents[0]?.children)
    .toMatchObject([{ name: "sign-up", state: "finished" }]);
});

// The badge and the header button of a child workspace live on it.
test("the workspace list gets the child workspaces of every run", async ({ paseo, workspaceId, play }) => {
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  expect(events.at(-1)?.runs[0]).not.toHaveProperty("childWorkspaces");
  const { workspace } = await play.startChild("sign-up");
  await expect.poll(() => events.at(-1)?.runs).toMatchObject([{ workspaceId, childWorkspaces: [workspace.id] }]);
});

// An agent can also create one for the run's own folder. Once that is gone, no worktree uses the run's branch.
test("the run's own branch is never deleted", async ({ paseo, workspaceId, play }) => {
  paseo.workspaces.push({ id: "wks_2", directory: play.root, parentWorkspaceId: workspaceId });
  await play.implement.createChild({ title: "Look", provider: "fake/large", workspaceId: "wks_2" });
  const { workspace } = await play.startChild("sign-up");
  git(play.root, "switch", "--quiet", "--detach");
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(() => paseo.workspaces).toEqual([]);
  await expect.poll(play.branches).toEqual(["newsletter"]);
  expect(existsSync(workspace.directory)).toBe(false);
  expect(play.leftovers()).toBeUndefined();
});

// Paseo ends the turn without telling anybody. The human went on with an agent of the finished run.
test("an agent that is archived with the run's workspace doesn't go on running in a finished run", async ({
  paseo,
  workspaceId,
  play,
}) => {
  await play.report();
  const prAgent = await paseo.waitForAgent("PR");
  await prAgent.callTool("deliverer_report", { pr });
  prAgent.endTurn();
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.summary).toBeTruthy();
  await prAgent.hear("Try another form");
  const workspace = prAgent.createWorkspace("sign-up");
  await prAgent.createChild({ title: "Try it", provider: "fake/large", workspaceId: workspace.id });
  const children = () => events.at(-1)?.run?.stages[4]?.agents[0]?.children;
  await expect.poll(children).toMatchObject([{ state: "running" }]);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await expect.poll(children).toMatchObject([{ state: "finished" }]);
  await paseo.reloadPlugin();
  const again = paseo.plugin.watch(runSubscription, { workspaceId }).events[0];
  expect(again?.run?.stages[4]?.agents[0]?.children).toMatchObject([{ state: "finished" }]);
});
