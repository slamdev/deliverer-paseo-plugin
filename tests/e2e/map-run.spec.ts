import type { Script, Step } from "../../dev/fake-script";
import { answerRound, ask, deliver, publish, report, specTitleOf } from "./play-run";
import { expect, goOn, test, writeScript } from "./test";

const folder = ".scratch/booking";
const map = `${folder}/map.md`;
const spec = `${folder}/spec.md`;
const branch = "work";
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

const scriptOf = (title: string): Script => [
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
    steps: [{ shell: "git merge --quiet --no-edit hours" }, report({ branch })],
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
  {
    prompt: `## Your input\n\n${map}`,
    steps: [publish(spec), report({ spec, title })],
  },
  // It finds nothing to cut, and so asks nothing.
  { prompt: `The spec to check is ${spec}.`, steps: [report({ spec })] },
  // It finds no assumption, and so asks nothing. Before Tickets, whose words its prompt has too.
  { prompt: `Implement handed on the branch \`${branch}\``, steps: [{ wait: "settle" }, report({ branch })] },
  { prompt: `The spec is ${spec}. Read it`, steps: [publish(slice.reference), report({ tickets: [slice] })] },
  {
    prompt: `The spec is ${spec}. Its tickets are:\n\n- ${slice.reference}: ${slice.title}`,
    steps: [...implementer("Booking form", "booking"), ...implementer("Opening hours", "hours")],
  },
  { prompt: `This run's code is on the branch \`${branch}\`.`, steps: [report({ branch })] },
  { prompt: "Take bookings for tables", steps: [ask("Is the deposit still unclear?")] },
];

test("a run without a forge goes from /deliver over its map to its summary, and ends at PR", async ({
  page,
  runTab,
  workspace,
}) => {
  const title = specTitleOf(workspace);
  writeScript(workspace, scriptOf(title));
  await deliver(page, "Take bookings for tables");

  const outline = runTab.getByRole("group", { name: "Run outline" }).getByRole("listitem");
  await expect(runTab.getByText("Settle this: Is the deposit still unclear?")).toBeVisible();
  await expect(outline).toContainText(["Refine", "Spec", "Trim", "Tickets", "Implement", "PR", "Merge", "Rollout"]);
  await expect(outline.filter({ hasText: "Work the map" })).toHaveCount(0);
  await answerRound(runTab, "Is the deposit still unclear?");

  await expect(runTab.getByText(`${deposit.reference}: ${deposit.title}`)).toBeVisible();
  await expect(outline.filter({ hasText: law.title })).toContainText(`${law.title}research · running`);
  // What Paseo tells of the agent, and the model by the name in its list of providers.
  await expect(outline.filter({ hasText: law.title })).toContainText("fake · Large");
  await answerRound(runTab, "Ten francs each?");
  await expect(outline.filter({ hasText: deposit.title })).toContainText(`${deposit.title}grilling · finished`);
  await expect(outline.filter({ hasText: refund.title })).toHaveCount(0);
  goOn(workspace, "the deposit");

  await expect(runTab.getByText(`Handed back: ${cancel.reference}: ${cancel.title}`)).toBeVisible();
  await expect(outline.filter({ hasText: refund.title })).toContainText(`${refund.title}grilling · finished`);
  await answerRound(runTab, "Is cancelling out of scope?");

  // Nothing is asked from here on, and Paseo takes a while to tell Implement of each child agent.
  await expect(runTab.getByText("Settle started with")).toBeVisible({ timeout: 40_000 });
  await expect(outline.last()).toHaveText("PRnot started");
  goOn(workspace, "settle");

  await expect(runTab.getByText("The run is finished", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(outline.last()).toHaveText(/^PRfinished/);
  const row = page.getByRole("button", { name: title, exact: true });
  await expect(row.getByText("Branch ready", { exact: true })).toBeVisible();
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
  ]);
  for (const child of ["Booking form", "Opening hours"]) {
    await expect(outline.filter({ hasText: child })).toContainText(`${child}finished`);
  }
  await expect(runTab.getByRole("link", { name: map })).toBeVisible();
});
