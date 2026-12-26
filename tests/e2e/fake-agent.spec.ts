import { cli, expect, goOn, runFakeAgent, startFakeAgent, test, whatAgentSaid, writeScript } from "./test";

// Paseo wakes a parent only a while after its child agent is done.
const wakeUp = { timeout: 20_000 };

// A stage with a child agent: its prompts are not the test's, its child works in another worktree of the project, and
// what it did in its first turn is needed in the next one.
test("a fake agent and its child follow their project's script", async ({ workspace }) => {
  writeScript(workspace, [
    {
      prompt: 'source-agent-title="Login" event="finished"',
      steps: [
        { shell: "git merge --quiet login && git log -1 --format=%s", save: "merged" },
        { tool: "archive_workspace", input: { workspaceId: "{{child.workspaceId}}" } },
        { say: "Merged {{merged}} from {{child.workspaceId}}" },
      ],
    },
    {
      prompt: "Build the login",
      steps: [
        { wait: "build" },
        { shell: "echo login > login.txt && git add . && git commit --quiet --message 'Add the login'" },
      ],
    },
    {
      prompt: "Implement the spec",
      steps: [
        { shell: "git commit --quiet --allow-empty --message Start && git branch --show-current", save: "branch" },
        {
          tool: "create_workspace",
          input: {
            isolation: "worktree",
            branchName: "login",
            baseBranch: "refs/heads/{{branch}}",
            background: true,
          },
          save: "child",
        },
        {
          tool: "create_agent",
          input: {
            title: "Login",
            provider: "fake/small",
            settings: { modeId: "auto" },
            workspaceId: "{{child.workspaceId}}",
            background: false,
            initialPrompt: "Build the login",
          },
          save: "agent",
        },
        { say: "Started {{agent.agentId}}" },
      ],
    },
  ]);

  const { agentId } = await startFakeAgent(workspace, "# A skill\n\nImplement the spec.\n\n---\n\nThe work");
  const [, childId] = /Started (\S+)/.exec(await whatAgentSaid(agentId)) ?? [];
  const child = await cli<{ Model: string; Mode: string; Status: string }>("inspect", childId ?? "");
  expect(child).toMatchObject({ Model: "small", Mode: "auto", Status: "running" });

  goOn(workspace, "build");
  await expect.poll(() => whatAgentSaid(agentId), wakeUp).toContain("Merged Add the login from wks_");
});

// Without a script, the prompt itself says what to do.
test("a fake agent takes a prompt without a script literally", async ({ workspace }) => {
  const said = await runFakeAgent(workspace, `inspect_workspace {"workspaceId": "${workspace.id}"}`);
  expect(said).toContain(workspace.title);
  await expect(runFakeAgent(workspace, "Fix the login")).rejects.toThrow('Neither "tools" nor');
});

// Paseo tells the parent about all of them in one prompt when they finish while it is busy.
test("a fake agent hears of every child agent that finished", async ({ workspace }) => {
  const children = ["Login", "Logout", "Signup"];
  writeScript(workspace, [
    ...children.map((title) => ({
      prompt: `source-agent-title="${title}" event="finished"`,
      steps: [{ say: `${title} is built` }],
    })),
    { prompt: "Build one ticket", steps: [{ wait: "build" }] },
    {
      prompt: "Implement the spec",
      steps: children.map((title) => ({
        tool: "create_agent",
        input: { title, provider: "fake/small", initialPrompt: "Build one ticket" },
      })),
    },
  ]);
  const { agentId } = await startFakeAgent(workspace, "Implement the spec");

  goOn(workspace, "build");
  const heardOf = async () => {
    const said = await whatAgentSaid(agentId);
    return children.filter((title) => said.includes(`${title} is built`));
  };
  await expect.poll(heardOf, wakeUp).toEqual(children);
});

// Paseo sees a turn that failed with the agent's own message.
test("a fake agent fails with a message", async ({ workspace }) => {
  writeScript(workspace, [{ prompt: "Write the spec", steps: [{ fail: "You have hit your limit" }] }]);

  await expect(runFakeAgent(workspace, "Write the spec")).rejects.toThrow("[System Error] You have hit your limit");
});

// The agent waits for the answer in Paseo's permission prompt, and its script can use it.
test("a fake agent asks for permission", async ({ workspace }) => {
  writeScript(workspace, [
    { prompt: "Open the PR", steps: [{ permission: "Push the branch", save: "push" }, { say: "Push {{push}}" }] },
  ]);
  const { agentId } = await startFakeAgent(workspace, "Open the PR", "--no-wait");

  const asked = async () => {
    const open = await cli<{ agentId: string; description: string }[]>("permit", "ls");
    return open.filter((request) => request.agentId === agentId).map(({ description }) => description);
  };
  await expect.poll(asked).toEqual(["Push the branch"]);
  await cli("permit", "allow", agentId, "--all");
  await expect.poll(() => whatAgentSaid(agentId)).toContain("Push allowed");
});

// A stopped turn plays no further step, and the agent still answers afterwards.
test("a fake agent stops when it is cancelled", async ({ workspace }) => {
  writeScript(workspace, [
    { prompt: "Build it", steps: [{ say: "Building" }, { wait: "build" }, { say: "Built" }] },
    { prompt: "Why?", steps: [{ say: "Because" }] },
  ]);
  const { agentId } = await startFakeAgent(workspace, "Build it", "--no-wait");
  await expect.poll(() => whatAgentSaid(agentId)).toBe("Building");

  await cli("stop", agentId);
  goOn(workspace, "build");
  await cli("send", agentId, "Why?");
  expect(await whatAgentSaid(agentId)).toBe("Building\nBecause");
});
