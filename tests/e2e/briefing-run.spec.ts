import { existsSync } from "node:fs";
import path from "node:path";
import type { Script } from "../../dev/fake-script";
import {
  answerRound,
  ask,
  askPrReviewers,
  deliver,
  NOBODY,
  publish,
  report,
  PR_REVIEWERS,
  specTitleOf,
} from "./play-run";
import { expect, goOn, test, writeScript } from "./test";

const folder = ".scratch/booking";
const briefing = `${folder}/briefing.md`;
const spec = `${folder}/spec.md`;
const tickets = [
  { reference: `${folder}/issues/01-book.md`, title: "Visitors book a table" },
  { reference: `${folder}/issues/02-cancel.md`, title: "Visitors cancel a table" },
];
const pr = "https://github.com/slamdev/booking/pull/7";

const lateCancel = "Cancelling a table that is already due";
const sameTable = "The same table booked twice";
const refuseIt = "Overrule: refuse the second booking";
const assumptions = [
  { title: lateCancel, body: "The command cancels it.", options: [{ label: "Accept" }], recommended: "Accept" },
  {
    title: sameTable,
    body: "The second booking replaces the first one.",
    options: [{ label: "Accept" }, { label: refuseIt }],
    recommended: "Accept",
  },
];

const openComment = "One comment is being fixed.";
const nothingOpen = "Every comment is fixed.";

const createChild = (settings: object) => ({
  tool: "create_agent",
  input: { title: "Booking form", workspaceId: "{{child.workspaceId}}", initialPrompt: "Build the form", ...settings },
});

// Answers are recognised by the question's title, which their message repeats.
const scriptOf = (title: string): Script => [
  {
    prompt: 'source-agent-title="Booking form" event="finished"',
    steps: [{ shell: "git merge --quiet booking-form" }, report({ pr })],
  },
  { prompt: "Build the form", steps: [{ tools: true }, { wait: "build" }, publish("booking.txt")] },
  {
    prompt: "**Do visitors pay a deposit?**",
    steps: [publish(briefing), report({ briefing }), { wait: "end Refine's turn" }],
  },
  { prompt: "**Test it at the booking form?**", steps: [publish(spec), report({ spec, title })] },
  {
    prompt: "**Drop the waiting list?**",
    steps: [
      { shell: `echo "No waiting list" >> ${spec} && git commit --quiet --all --message "Drop the waiting list"` },
      report({ spec }),
    ],
  },
  {
    prompt: "**Are these two tickets right?**",
    steps: [publish(...tickets.map(({ reference }) => reference)), report({ tickets })],
  },
  { prompt: `## Your input\n\n${briefing}`, steps: [ask("Test it at the booking form?")] },
  { prompt: `The spec to check is ${spec}.`, steps: [ask("Drop the waiting list?")] },
  { prompt: `The spec is ${spec}. Read it`, steps: [ask("Are these two tickets right?")] },
  {
    prompt: `The spec is ${spec}. Its tickets are:\n\n- ${tickets[0]?.reference}: ${tickets[0]?.title}`,
    steps: [
      {
        tool: "create_workspace",
        input: {
          isolation: "worktree",
          branchName: "booking-form",
          baseBranch: "refs/heads/work",
          background: true,
        },
        save: "child",
      },
      createChild({ provider: "fake/large" }),
      createChild({ provider: "fake/small", settings: { modeId: "auto" } }),
    ],
  },
  { prompt: 'source-agent-title="Overruled" event="finished"', steps: [report({ pr })] },
  { prompt: "Refuse a second booking", steps: [{ wait: "change it" }, publish("refused.txt")] },
  {
    prompt: `**${lateCancel}**\nAccept\n\n**${sameTable}**\n${refuseIt}`,
    steps: [
      {
        tool: "create_agent",
        input: {
          title: "Overruled",
          provider: "fake/small",
          settings: { modeId: "auto" },
          initialPrompt: "Refuse a second booking",
        },
      },
    ],
  },
  {
    prompt: `Implement handed on the draft PR ${pr}.`,
    steps: [{ tool: "deliverer_ask", input: { questions: assumptions } }],
  },
  { prompt: `This run's code is in the draft PR ${pr}.`, steps: [report({ pr })] },
  {
    prompt: `**${PR_REVIEWERS}**\n${NOBODY}`,
    steps: [report({ merged: true })],
  },
  {
    prompt: `The PR ${pr} is merged.`,
    steps: [{ say: "The release is there" }, report({ ending: "shipped" })],
  },
  { prompt: 'source-agent-title="Early comment" event="finished"', steps: [askPrReviewers(nothingOpen)] },
  { prompt: "Name the table in the reply", steps: [{ wait: "fix the comment" }, publish("reply.txt")] },
  {
    prompt: `PR handed on ${pr}, ready for review`,
    steps: [
      askPrReviewers(openComment),
      {
        tool: "create_agent",
        input: {
          title: "Early comment",
          provider: "fake/small",
          settings: { modeId: "auto" },
          initialPrompt: "Name the table in the reply",
        },
      },
    ],
  },
  { prompt: "Why is there a deposit?", steps: [{ say: "You wanted one" }] },
  { prompt: "Take bookings for tables", steps: [ask("Do visitors pay a deposit?", "Can they cancel?")] },
];

// The human types the command and from then on only answers questions.
test("a run without a map goes from /deliver over its briefing to its summary", async ({ page, runTab, workspace }) => {
  const title = specTitleOf(workspace);
  writeScript(workspace, scriptOf(title));
  await deliver(page, "Take bookings for tables");

  const outline = runTab.getByRole("group", { name: "Run outline" }).getByRole("listitem");
  const stages = ["Refine", "Spec", "Trim", "Tickets", "Implement", "Settle", "PR", "Merge", "Rollout"];
  await expect(outline).toContainText(stages);
  await expect(outline.filter({ hasText: "Work the map" })).toHaveCount(0);
  await answerRound(runTab, "Do visitors pay a deposit?", "Can they cancel?");
  await expect(runTab.getByText(/Accepted\. The run moves on without you\./)).toBeVisible();
  await expect(outline.nth(1)).toHaveText("Specnot started");
  goOn(workspace, "end Refine's turn");

  await expect(runTab.getByText("Spec started with")).toBeVisible();
  await expect(runTab.getByText(briefing, { exact: true })).toBeVisible();
  const oldName = page.getByRole("button", { name: workspace.title, exact: true });
  await expect(oldName).toBeVisible();
  await answerRound(runTab, "Test it at the booking form?");

  await expect(runTab.getByText("Trim started with")).toBeVisible();
  await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
  await expect(oldName).toHaveCount(0);
  await answerRound(runTab, "Drop the waiting list?");

  await expect(runTab.getByText("Tickets started with")).toBeVisible();

  // The human looks up an earlier answer, and the tab is still there after the app was closed.
  await runTab.getByRole("button", { name: "Refine, finished" }).click();
  await expect(runTab.getByText("Refine started with")).toBeVisible();
  await page.reload();
  await expect(runTab.getByText("Refine started with")).toBeVisible();
  await expect(runTab.getByText("Tickets: 1 question")).toBeVisible();
  await runTab.getByRole("button", { name: "Open Tickets" }).click();
  await answerRound(runTab, "Are these two tickets right?");

  await expect(runTab.getByText("Implement started with")).toBeVisible();
  await expect(runTab.getByText(/This agent was not created\. Agents here use provider/)).toBeVisible();
  // One, because the other was refused.
  const child = outline.filter({ hasText: "Booking form" });
  await expect(child).toContainText("Booking formrunning");
  await child.getByRole("button").click();
  await expect(runTab.getByText(/deliverer_skill/)).toBeVisible();
  await expect(runTab.getByText(/deliverer_(ask|report)/)).toHaveCount(0);
  await runTab.getByRole("button", { name: "Implement, running" }).click();
  await expect(outline.nth(4)).toHaveText(/^Implementrunning/);
  goOn(workspace, "build");

  await expect(runTab.getByText("Settle started with")).toBeVisible({ timeout: 20_000 });
  await runTab.getByRole("radio", { name: "Accept" }).click();
  await runTab.getByRole("button", { name: "Next" }).click();
  await runTab.getByRole("radio", { name: refuseIt }).click();
  await runTab.getByRole("button", { name: "Review" }).click();
  await runTab.getByRole("button", { name: "Send answers" }).click();
  // It reports only once its implementer is done.
  const overruled = outline.filter({ hasText: "Overruled" });
  await expect(overruled).toContainText("Overruledrunning");
  await expect(outline.nth(6)).toHaveText(/^Settlerunning/);
  await expect(outline.last()).toHaveText("Rolloutnot started");
  goOn(workspace, "change it");

  await expect(runTab.getByText("Merge started with")).toBeVisible({ timeout: 20_000 });
  const comment = outline.filter({ hasText: "Early comment" });
  await expect(comment).toContainText("Early commentrunning");
  await expect(runTab.getByText(openComment)).toBeVisible();
  await expect(outline.filter({ hasText: /^Merge/ })).toHaveText(/^Merge1 question/);
  goOn(workspace, "fix the comment");

  // The end of its implementer wakes Merge, whose new round takes the place of the open one.
  await expect(runTab.getByText(nothingOpen)).toBeVisible();
  await expect(runTab.getByText(openComment)).toHaveCount(0);
  await expect(comment).toContainText("Early commentfinished");
  await expect(runTab.getByText("Shipped", { exact: true })).toHaveCount(0);
  await runTab.getByRole("radio", { name: NOBODY }).click();
  await runTab.getByRole("button", { name: "Review", exact: true }).click();
  await runTab.getByRole("button", { name: "Send answers" }).click();

  await expect(runTab.getByText("Rollout started with")).toBeVisible({ timeout: 20_000 });
  await expect(runTab.getByText("Shipped", { exact: true })).toBeVisible();
  await expect(runTab.getByText("The release is there")).toBeVisible();
  await expect(outline).toContainText(stages);
  await expect(outline.filter({ hasText: "Work the map" })).toHaveCount(0);
  await expect(outline.filter({ hasText: "not started" })).toHaveCount(0);
  await expect(child).toContainText("Booking formfinished");
  await expect(overruled).toContainText("Overruledfinished");
  // They worked in the run's workspace, so nobody had to merge this.
  for (const file of ["refused.txt", "reply.txt"]) expect(existsSync(path.join(workspace.path, file))).toBe(true);

  await runTab.getByRole("textbox", { name: "Message agent..." }).fill("Why is there a deposit?");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("You wanted one")).toBeVisible();
  await expect(runTab.getByRole("link", { name: pr }).first()).toHaveAttribute("href", pr);
  await runTab.getByRole("link", { name: "Visitors cancel a table" }).click();
  await expect(page.getByText(`About ${tickets[1]?.reference}`)).toBeVisible();
});
