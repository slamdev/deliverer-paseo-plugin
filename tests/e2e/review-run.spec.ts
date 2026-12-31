import { readAgentText } from "../../dev/bundle-agent-texts";
import type { Script, Step } from "../../dev/fake-script";
import { askPrReviewers, deliver, publish, report } from "./play-run";
import { cliOf, expect, goOn, testWithOwnPaseo, writeScript } from "./test";

const wording = {
  id: "wording",
  isOn: true,
  name: "Wording",
  prompt:
    "Look at every message that a visitor sees.\n\n## What counts\n\nOnly words that a visitor can misunderstand.",
  // No other settings row has these values, so nothing else lets this reviewer in.
  row: { provider: "fake", model: "large", thinking: null, mode: "auto" },
};

const test = testWithOwnPaseo("review-run", { review: { custom: [wording] } });

const issue = (number: number) => `https://github.com/slamdev/booking/issues/${number}`;
const spec = issue(2);
const pr = "https://github.com/slamdev/booking/pull/7";
const codeReview = "/code-review high origin/main...work";
const securityReview = "/security-review Compare with origin/main, not with origin/HEAD";
const rules = readAgentText("shared/review-rules").replaceAll("{{branch}}", "work").replaceAll("<target>", "main");
const wordingReview = `${wording.prompt}\n\n${rules.trimEnd()}`;
const bug = "A table can be booked twice";
const nit = "“Full” can mean the room or the day";
const fix = "Refuse a second booking";
const mergeBody = "Two comments are being fixed.";

const child = (title: string, provider: string, initialPrompt: string) => ({
  tool: "create_agent",
  input: { title, provider, settings: { modeId: "auto" }, initialPrompt },
});
const startCodeReview = child("Code review", "fake-claude/large", codeReview);
const startFirstRound = [
  startCodeReview,
  child("Security review", "fake-claude/large", securityReview),
  child(wording.name, "fake/large", wordingReview),
];
const finished = (title: string) => `source-agent-title="${title}" event="finished"`;
// Lets every wait for this name end, as `goOn` does for a test.
const tell = (name: string): Step => ({
  shell: `go="$(git rev-parse --git-common-dir)/fake-agent/go" && mkdir -p "$go" && touch "$go/${name}"`,
});

const script: Script = [
  // The code review ends only once both were heard, so its end is the end of the first round.
  { prompt: finished("Security review"), steps: [tell("security review heard")] },
  { prompt: finished(wording.name), steps: [tell("wording heard")] },
  // The news of a reviewer's end holds its last message, which tells the two rounds apart.
  { prompt: bug, steps: [child("Fixes of round 1", "fake/small", fix)] },
  { prompt: finished("Fixes of round 1"), steps: [startCodeReview] },
  { prompt: finished("Code review"), steps: [report({ pr }), { say: "Two rounds, one finding fixed" }] },
  {
    prompt: codeReview,
    steps: [
      { wait: "security review heard" },
      { wait: "wording heard" },
      // Both rounds have the same prompt, so what it finds has to come from the code.
      { shell: `test -e fixed.txt && echo "No findings" || echo "${bug}"` },
    ],
  },
  { prompt: securityReview, steps: [{ wait: "review" }, { say: "No findings" }] },
  { prompt: wordingReview, steps: [{ wait: "review" }, { say: nit }] },
  { prompt: fix, steps: [{ wait: "fix" }, publish("fixed.txt")] },
  { prompt: `## Your input\n\n${issue(1)}`, steps: [report({ spec, title: "Visitors book a table online" })] },
  { prompt: `The spec to check is ${spec}.`, steps: [report({ spec })] },
  {
    prompt: `The spec is ${spec}. Read it`,
    steps: [report({ tickets: [{ reference: issue(3), title: "Visitors book a table" }] })],
  },
  { prompt: `The spec is ${spec}. Its tickets are:`, steps: [report({ pr })] },
  { prompt: `Implement handed on the draft PR ${pr}.`, steps: [report({ pr })] },
  { prompt: `Settle handed on the draft PR ${pr}.`, steps: startFirstRound },
  { prompt: `This run's code is in the draft PR ${pr}.`, steps: [report({ pr })] },
  {
    prompt: `PR handed on ${pr}, ready for review`,
    steps: [
      { ...child("Slow comment", "fake/small", "Reword every message"), save: "slow" },
      child("Quick comment", "fake/small", "Correct one word"),
      askPrReviewers(mergeBody),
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
      report({ merged: true }),
    ],
  },
  {
    prompt: `The PR ${pr} is merged.`,
    steps: [report({ ending: "shipped" }), { say: "The release is there" }],
  },
  // Paseo also tells Merge of the one that it stopped itself.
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

// Every agent that Review started, in that order: its settings, all it was told and the last it said.
async function readChildren(instance: string, workspaceId: string) {
  const agents = await cliOf<{ id: string; name: string; createdAt: string; workspaceId: string }[]>(
    instance,
    "ls",
    "--global",
    "--background",
  );
  const ofRun = agents
    .filter((agent) => agent.workspaceId === workspaceId)
    .toSorted((one, other) => one.createdAt.localeCompare(other.createdAt));
  const review = ofRun.find(({ name }) => name === "Review");
  const all = await Promise.all(
    ofRun.map(async ({ id, name }) => {
      const { Provider, Model, Mode, ParentAgentId } = await cliOf<Record<string, string>>(instance, "inspect", id);
      const { items } = await cliOf<{ items: ChatItem[] }>(instance, "logs", id);
      const told = items.flatMap(({ agentMessage }) => agentMessage?.text ?? []);
      const said = items.findLast(({ type }) => type === "assistant_message")?.text?.trim();
      return { parent: ParentAgentId, child: { name, settings: `${Provider}/${Model}, ${Mode}`, told, said } };
    }),
  );
  return all.filter(({ parent }) => parent === review?.id).map(({ child }) => child);
}

// Refine to Settle ask nothing here, so that Review comes soon.
test("a run with Review goes round by round until nothing is found", async ({ page, runTab, workspace, instance }) => {
  writeScript(workspace, script);
  await deliver(page, "Take bookings for tables");

  const outline = runTab.getByRole("group", { name: "Run outline" }).getByRole("listitem");
  const agent = (title: string) => outline.filter({ hasText: title });
  await expect(runTab.getByText("Review started with")).toBeVisible({ timeout: 40_000 });
  await expect(agent("Code review")).toContainText("Code reviewrunning");
  await expect(agent("Security review")).toContainText("Security reviewrunning");
  await expect(agent("Wording")).toContainText("Wordingrunning");
  await expect(outline.last()).toHaveText("Rolloutnot started");
  goOn(workspace, "review");

  await expect(agent("Fixes of round 1")).toContainText("Fixes of round 1running", { timeout: 20_000 });
  await expect(agent("Code review")).toContainText("Code reviewfinished");
  // What the outline tells of its work comes from Paseo.
  await expect(agent("Code review")).toContainText(" · $0.25 · fake-claude · Large");
  await expect(agent("Security review")).toContainText("Security reviewfinished");
  await expect(agent("Wording")).toContainText("Wordingfinished");
  goOn(workspace, "fix");

  await expect(runTab.getByText("Merge started with")).toBeVisible({ timeout: 40_000 });
  await expect(runTab.getByText(mergeBody)).toBeVisible();
  await expect(agent("Slow comment")).toContainText("Slow commentrunning");
  await expect(agent("Quick comment")).toContainText("Quick commentrunning");
  await expect(runTab.getByText("Shipped", { exact: true })).toHaveCount(0);
  goOn(workspace, "merge");

  // The human has answered nothing.
  await expect(runTab.getByText("Shipped", { exact: true })).toBeVisible();
  await expect(runTab.getByText(mergeBody)).toHaveCount(0);
  await expect(agent("Slow comment")).toContainText("Slow commentstopped");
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
    "Merge",
    "Rollout",
  ]);
  await expect(outline.filter({ hasText: "not started" })).toHaveCount(0);

  const claude = "fake-claude/large, auto";
  expect(await readChildren(instance, workspace.id)).toEqual([
    { name: "Code review", settings: claude, told: [codeReview], said: bug },
    { name: "Security review", settings: claude, told: [securityReview], said: "No findings" },
    { name: "Wording", settings: "fake/large, auto", told: [wordingReview], said: nit },
    { name: "Fixes of round 1", settings: "fake/small, auto", told: [fix], said: undefined },
    { name: "Code review", settings: claude, told: [codeReview], said: "No findings" },
  ]);
});
