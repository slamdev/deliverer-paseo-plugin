import type { Script, Step } from "../../dev/fake-script";
import { answerRound, ask, deliver, publish, report } from "./play-run";
import { expect, goOn, test, writeScript } from "./test";

const folder = ".scratch/booking";
const map = `${folder}/map.md`;
const spec = `${folder}/spec.md`;
const pr = "https://github.com/slamdev/booking/pull/7";
const ticket = (file: string, title: string, type: string) => ({
  reference: `${folder}/issues/${file}.md`,
  title,
  type,
});
const law = ticket("01-law", "What does the law ask?", "research");
const deposit = ticket("02-deposit", "Do visitors pay a deposit?", "grilling");
const cancel = ticket("03-cancel", "Until when can they cancel?", "grilling");
// Blocked by the law and the deposit.
const refund = ticket("04-refund", "Who gets the deposit back?", "grilling");
const slice = { reference: `${folder}/slices/01-book.md`, title: "Visitors book a table" };

const promptOf = ({ reference, title }: typeof law) => `with this ticket: ${reference} (${title}).`;
const finished = (title: string) => `source-agent-title="${title}" event="finished"`;

// An implementer in a workspace of its own, which is what Implement's suffix asks for.
const implementer = (title: string, branchName: string): Step[] => [
  {
    tool: "create_workspace",
    input: { isolation: "worktree", branchName, baseBranch: "refs/heads/work", background: true },
    save: branchName,
  },
  {
    tool: "create_agent",
    input: {
      title,
      workspaceId: `{{${branchName}.workspaceId}}`,
      provider: "fake/small",
      settings: { modeId: "auto" },
      initialPrompt: `Build ${branchName}`,
    },
  },
];

const script: Script = [
  // Paseo tells of both at once if they end together, and only the last one merged may report.
  {
    prompt: finished("Booking form"),
    steps: [
      { shell: "git merge --quiet booking" },
      {
        shell: 'go="$(git rev-parse --git-common-dir)/fake-agent/go" && mkdir -p "$go" && touch "$go/the booking form"',
      },
    ],
  },
  {
    prompt: finished("Opening hours"),
    steps: [{ shell: "git merge --quiet --no-edit hours" }, report({ pr })],
  },
  { prompt: "Build booking", steps: [publish("booking.txt")] },
  { prompt: "Build hours", steps: [{ wait: "the booking form" }, publish("hours.txt")] },
  {
    prompt: "**Is the deposit still unclear?**",
    steps: [
      publish(map, ...[law, deposit, cancel, refund].map(({ reference }) => reference)),
      report({ map, workable: [deposit, law, cancel] }),
    ],
  },
  {
    prompt: promptOf(law),
    steps: [{ wait: "the deposit" }, report({ outcome: "closed", workable: [refund] })],
  },
  { prompt: promptOf(deposit), steps: [ask("Ten francs each?")] },
  { prompt: "**Ten francs each?**", steps: [report({ outcome: "closed", workable: [] })] },
  {
    prompt: promptOf(cancel),
    steps: [report({ outcome: "handed back", reason: "The cook has to say", workable: [] })],
  },
  { prompt: promptOf(refund), steps: [report({ outcome: "closed", workable: [] })] },
  { prompt: `Read the whole map ${map}`, steps: [ask("Is cancelling out of scope?")] },
  { prompt: "**Is cancelling out of scope?**", steps: [report({ complete: true })] },
  { prompt: `## Your input\n\n${map}`, steps: [publish(spec), report({ spec })] },
  // It finds nothing to cut, and so asks nothing.
  { prompt: `The spec to check is ${spec}.`, steps: [report({ spec })] },
  { prompt: `The spec is ${spec}. Read it`, steps: [publish(slice.reference), report({ tickets: [slice] })] },
  {
    prompt: `The spec is ${spec}. Its tickets are:\n\n- ${slice.reference}: ${slice.title}`,
    steps: [...implementer("Booking form", "booking"), ...implementer("Opening hours", "hours")],
  },
  // It finds no assumption, and so asks nothing.
  { prompt: `Implement handed on the draft PR ${pr}.`, steps: [report({ pr })] },
  { prompt: `This run's code is in the draft PR ${pr}.`, steps: [report({ pr })] },
  { prompt: `PR handed on ${pr}, ready for review`, steps: [report({ ending: "shipped" })] },
  { prompt: "Take bookings for tables", steps: [ask("Is the deposit still unclear?")] },
];

test("a run goes from /deliver over its map to its summary", async ({ page, runTab, workspace }) => {
  writeScript(workspace, script);
  await deliver(page, "Take bookings for tables");

  const outline = runTab.getByRole("list", { name: "Run outline" }).getByRole("listitem");
  await expect(runTab.getByText("Settle this: Is the deposit still unclear?")).toBeVisible();
  await expect(outline).toContainText(["Refine", "Spec", "Trim", "Tickets", "Implement", "PR", "Ship"]);
  await expect(outline.filter({ hasText: "Work the map" })).toHaveCount(0);
  await answerRound(runTab, "Is the deposit still unclear?");

  await expect(runTab.getByText(`${deposit.reference}: ${deposit.title}`)).toBeVisible();
  await expect(outline.filter({ hasText: law.title })).toHaveText(`${law.title}research · running`);
  await answerRound(runTab, "Ten francs each?");
  await expect(outline.filter({ hasText: deposit.title })).toHaveText(`${deposit.title}grilling · finished`);
  await expect(outline.filter({ hasText: refund.title })).toHaveCount(0);
  goOn(workspace, "the deposit");

  await expect(runTab.getByText(`Handed back: ${cancel.reference}: ${cancel.title}`)).toBeVisible();
  await expect(outline.filter({ hasText: refund.title })).toHaveText(`${refund.title}grilling · finished`);
  await answerRound(runTab, "Is cancelling out of scope?");

  // Nothing is asked from here on, and Paseo takes a while to tell Implement of each child agent.
  await expect(runTab.getByText("Shipped", { exact: true })).toBeVisible({ timeout: 40_000 });
  await expect(outline).toContainText([
    "Refine",
    "Work the map",
    "Map agent",
    "Spec",
    "Trim",
    "Tickets",
    "Implement",
    "Settle",
    "PR",
    "Ship",
  ]);
  for (const child of ["Booking form", "Opening hours"]) {
    await expect(outline.filter({ hasText: child })).toHaveText(`${child}finished`);
  }
  await expect(runTab.getByRole("link", { name: map })).toBeVisible();
});
