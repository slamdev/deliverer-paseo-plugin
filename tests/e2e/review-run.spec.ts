import type { Script, Step } from "../../dev/fake-script";
import { askReviewers, deliver, publish, report } from "./play-run";
import { cliOf, expect, goOn, testWithOwnPaseo, writeScript } from "./test";

const test = testWithOwnPaseo("review-run", { review: true });

const issue = (number: number) => `https://github.com/slamdev/booking/issues/${number}`;
const spec = issue(2);
const pr = "https://github.com/slamdev/booking/pull/7";
const codeReview = "/code-review high origin/main...work";
const securityReview = "/security-review Compare with origin/main, not with origin/HEAD";
const bug = "A table can be booked twice";
const hole = "Anyone can cancel";
const fix = "Refuse a second booking";
const shipBody = "Rolled out means a release. Two comments are being fixed.";

const child = (title: string, provider: string, initialPrompt: string) => ({
  tool: "create_agent",
  input: { title, provider, settings: { modeId: "auto" }, initialPrompt },
});
const startRound = (round: number): Step[] => [
  child(`Code review ${round}`, "fake-claude/large", codeReview),
  child(`Security review ${round}`, "fake-claude/large", securityReview),
];
const finished = (title: string) => `source-agent-title="${title}" event="finished"`;

// Both rounds have the same prompts, so what a reviewer finds has to come from the code.
const find = (fault: string): Step => ({ shell: `test -e fixed.txt && echo "No findings" || echo "${fault}"` });

const script: Script = [
  // The code review ends only once this was heard, so its end is the end of the round. The commit tells the rounds apart.
  ...[1, 2].map((round) => ({
    prompt: finished(`Security review ${round}`),
    steps: [
      {
        shell:
          'go="$(git rev-parse --git-common-dir)/fake-agent/go" && mkdir -p "$go" && touch "$go/heard at $(git rev-parse HEAD)"',
      },
    ],
  })),
  { prompt: finished("Code review 1"), steps: [child("Fixes of round 1", "fake/small", fix)] },
  { prompt: finished("Fixes of round 1"), steps: startRound(2) },
  { prompt: finished("Code review 2"), steps: [report({ pr }), { say: "Two rounds, one finding fixed" }] },
  {
    prompt: codeReview,
    steps: [{ shell: "git rev-parse HEAD", save: "commit" }, { wait: "heard at {{commit}}" }, find(bug)],
  },
  { prompt: securityReview, steps: [{ wait: "review" }, find(hole)] },
  { prompt: fix, steps: [{ wait: "fix" }, publish("fixed.txt")] },
  { prompt: `## Your input\n\n${issue(1)}`, steps: [report({ spec })] },
  { prompt: `The spec to check is ${spec}.`, steps: [report({ spec })] },
  {
    prompt: `The spec is ${spec}. Read it`,
    steps: [report({ tickets: [{ reference: issue(3), title: "Visitors book a table" }] })],
  },
  { prompt: `The spec is ${spec}. Its tickets are:`, steps: [report({ pr })] },
  { prompt: `Implement handed on the draft PR ${pr}.`, steps: [report({ pr })] },
  { prompt: `Settle handed on the draft PR ${pr}.`, steps: startRound(1) },
  { prompt: `This run's code is in the draft PR ${pr}.`, steps: [report({ pr })] },
  {
    prompt: `PR handed on ${pr}, ready for review`,
    steps: [
      { ...child("Slow comment", "fake/small", "Reword every message"), save: "slow" },
      child("Quick comment", "fake/small", "Correct one word"),
      askReviewers(shipBody),
    ],
  },
  { prompt: "Reword every message", steps: [{ wait: "never" }] },
  { prompt: "Correct one word", steps: [{ wait: "merge" }] },
  // Stands for the news of the merge, because no real PR is watched here.
  {
    prompt: finished("Quick comment"),
    steps: [
      { tool: "cancel_agent", input: { agentId: "{{slow.agentId}}" } },
      { tool: "deliverer_ask", input: { questions: [] } },
      report({ ending: "shipped" }),
      { say: "The release is there" },
    ],
  },
  // Paseo also tells Ship of the one that it stopped itself.
  { prompt: 'source-agent-title="Slow comment"', steps: [{ say: "I stopped that one" }] },
  {
    prompt: "Take bookings for tables",
    steps: [{ shell: "git commit --quiet --allow-empty --message Start" }, report({ briefing: issue(1) })],
  },
];

interface ChatItem {
  type: string;
  text?: string;
  agentMessage?: { text: string };
}

// Every agent of the run that Review started: its settings, all it was told and the last it said.
async function readChildren(instance: string, workspaceId: string) {
  const agents = await cliOf<{ id: string; name: string; workspaceId: string }[]>(
    instance,
    "ls",
    "--global",
    "--background",
  );
  const children = agents.filter((agent) => agent.workspaceId === workspaceId && / \d$/.test(agent.name));
  return Promise.all(
    children.map(async ({ id, name }) => {
      const { Provider, Model, Mode } = await cliOf<Record<string, string>>(instance, "inspect", id);
      const { items } = await cliOf<{ items: ChatItem[] }>(instance, "logs", id);
      const told = items.flatMap(({ agentMessage }) => agentMessage?.text ?? []);
      const said = items.findLast(({ type }) => type === "assistant_message")?.text;
      return { name, settings: `${Provider}/${Model}, ${Mode}`, told, said };
    }),
  );
}

// Refine to Settle ask nothing here, so that Review comes soon.
test("a run with Review goes round by round until nothing is found", async ({ page, runTab, workspace, instance }) => {
  writeScript(workspace, script);
  await deliver(page, "Take bookings for tables");

  const outline = runTab.getByRole("list", { name: "Run outline" }).getByRole("listitem");
  const agent = (title: string) => outline.filter({ hasText: title });
  await expect(runTab.getByText("Review started with")).toBeVisible({ timeout: 40_000 });
  await expect(agent("Code review 1")).toHaveText("Code review 1running");
  await expect(agent("Security review 1")).toHaveText("Security review 1running");
  await expect(outline.last()).toHaveText("Shipnot started");
  goOn(workspace, "review");

  await expect(agent("Fixes of round 1")).toHaveText("Fixes of round 1running", { timeout: 20_000 });
  await expect(agent("Code review 1")).toHaveText("Code review 1finished");
  await expect(agent("Security review 1")).toHaveText("Security review 1finished");
  await expect(agent("Code review 2")).toHaveCount(0);
  goOn(workspace, "fix");

  await expect(runTab.getByText("Ship started with")).toBeVisible({ timeout: 40_000 });
  await expect(runTab.getByText(shipBody)).toBeVisible();
  await expect(agent("Slow comment")).toHaveText("Slow commentrunning");
  await expect(agent("Quick comment")).toHaveText("Quick commentrunning");
  await expect(runTab.getByText("Shipped", { exact: true })).toHaveCount(0);
  goOn(workspace, "merge");

  // The human has answered nothing.
  await expect(runTab.getByText("Shipped", { exact: true })).toBeVisible();
  await expect(runTab.getByText(shipBody)).toHaveCount(0);
  await expect(agent("Slow comment")).toHaveText("Slow commentstopped");
  await expect(runTab.getByText("The release is there")).toBeVisible();
  await expect(outline).toContainText([
    "Refine",
    "Spec",
    "Trim",
    "Tickets",
    "Implement",
    "Settle",
    "Review",
    "PR",
    "Ship",
  ]);
  await expect(outline.filter({ hasText: "not started" })).toHaveCount(0);

  const reviewer = "fake-claude/large, auto";
  const children = await readChildren(instance, workspace.id);
  expect(children.toSorted((one, other) => one.name.localeCompare(other.name))).toEqual([
    { name: "Code review 1", settings: reviewer, told: [codeReview], said: bug },
    { name: "Code review 2", settings: reviewer, told: [codeReview], said: "No findings" },
    { name: "Fixes of round 1", settings: "fake/small, auto", told: [fix], said: undefined },
    { name: "Security review 1", settings: reviewer, told: [securityReview], said: hole },
    { name: "Security review 2", settings: reviewer, told: [securityReview], said: "No findings" },
  ]);
});
