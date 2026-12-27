import { cli, expect, goOn, runFakeAgent, startFakeAgent, test, whatAgentSaid, writeScript } from "./test";

const asClaude = ["--provider", "fake-claude"];

const review = (title: string, initialPrompt: string, save: string) => ({
  tool: "create_agent",
  input: { title, provider: "fake-claude/small", settings: { modeId: "auto" }, initialPrompt },
  save,
});

// Like Review: a child agent's prompt is a command alone, and the parent is still busy with the end of one when the other
// ends.
test("a fake Claude and its reviewers follow their project's script", async ({ workspace }) => {
  writeScript(workspace, [
    ...["Code review", "Security review"].map((title) => ({
      prompt: `source-agent-title="${title}" event="finished"`,
      steps: [{ wait: "answer" }, { say: `Heard of ${title}` }],
    })),
    { prompt: "/code-review high origin/main...work", steps: [{ wait: "review" }, { say: "No bugs" }] },
    { prompt: "/security-review Compare", steps: [{ wait: "review" }, { say: "No holes" }] },
    {
      prompt: "Review the code",
      steps: [
        { shell: "git branch --show-current", save: "branch" },
        review("Code review", "/code-review high origin/main...{{branch}}", "code"),
        review("Security review", "/security-review Compare with origin/main", "security"),
        { say: "Started {{code.agentId}} and {{security.agentId}}" },
      ],
    },
  ]);

  const { agentId } = await startFakeAgent(workspace, "Review the code", ...asClaude);
  const [, code = "", security = ""] = /Started (\S+) and (\S+)/.exec(await whatAgentSaid(agentId)) ?? [];
  for (const reviewer of [code, security]) {
    expect(await cli("inspect", reviewer)).toMatchObject({ Model: "small", Mode: "auto", Status: "running" });
  }

  goOn(workspace, "review");
  // Paseo wakes a parent only a while after its child agent is done.
  const wakeUp = { timeout: 20_000 };
  const countEnds = async () => {
    const { items } = await cli<{ items: { name?: string }[] }>("logs", agentId);
    return items.filter(({ name }) => name === "agent_finished").length;
  };
  await expect.poll(countEnds, wakeUp).toBe(2);
  goOn(workspace, "answer");
  const heard = expect.poll(() => whatAgentSaid(agentId), wakeUp);
  await heard.toMatch(/Heard of Code review[^]*Heard of Security|Heard of Security[^]*Heard of Code review/);
  await expect.poll(() => cli("inspect", agentId)).toMatchObject({ Status: "idle" });
  expect(await whatAgentSaid(code)).toBe("No bugs");
  expect(await whatAgentSaid(security)).toBe("No holes");
});

// A mistake in a script has to show, and must not look like a finished turn.
test("a fake Claude fails its turn where a step goes wrong", async ({ workspace }) => {
  writeScript(workspace, [
    { prompt: "Look at the code", steps: [{ shell: "echo broken >&2; exit 3" }, { say: "Fine" }] },
    { prompt: "Push it", steps: [{ permission: "Push the branch" }] },
  ]);

  await expect(runFakeAgent(workspace, "Look at the code", ...asClaude)).rejects.toThrow("ended with 3: broken");
  await expect(runFakeAgent(workspace, "Push it", ...asClaude)).rejects.toThrow("Not a step of this agent");
});
