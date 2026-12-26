import type { Locator } from "@playwright/test";
import type { Script } from "../../dev/fake-script";
import { expect, goOn, test, writeScript } from "./test";

const folder = ".scratch/booking";
const briefing = `${folder}/briefing.md`;
const spec = `${folder}/spec.md`;
const tickets = [
  { reference: `${folder}/issues/01-book.md`, title: "Visitors book a table" },
  { reference: `${folder}/issues/02-cancel.md`, title: "Visitors cancel a table" },
];
const pr = "https://github.com/slamdev/booking/pull/7";

const ask = (...titles: string[]) => ({
  tool: "deliverer_ask",
  input: { questions: titles.map((title) => ({ title, body: `Settle this: ${title}`, recommended: "Yes" })) },
});

const publish = (...files: string[]) => ({
  shell: `mkdir -p ${folder}/issues && for file in ${files.join(" ")}; do echo "# About $file" > "$file"; done && git add . && git commit --quiet --message "Add ${files.length} files"`,
});

const report = (input: object) => ({ tool: "deliverer_report", input: { ...input } });

const createChild = (settings: object) => ({
  tool: "create_agent",
  input: { title: "Booking form", workspaceId: "{{child.workspaceId}}", initialPrompt: "Build the form", ...settings },
});

// Answers are recognised by the question's title, which their message repeats.
const script: Script = [
  {
    prompt: 'source-agent-title="Booking form" event="finished"',
    steps: [{ shell: "git merge --quiet booking-form" }, report({ pr })],
  },
  { prompt: "Build the form", steps: [{ tools: true }, { wait: "build" }, publish("booking.txt")] },
  {
    prompt: "**Do visitors pay a deposit?**",
    steps: [publish(briefing), report({ briefing }), { wait: "end Refine's turn" }],
  },
  { prompt: "**Test it at the booking form?**", steps: [publish(spec), report({ spec })] },
  {
    prompt: "**Are these two tickets right?**",
    steps: [publish(...tickets.map(({ reference }) => reference)), report({ tickets })],
  },
  { prompt: `## Your input\n\n${briefing}`, steps: [ask("Test it at the booking form?")] },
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
  { prompt: `Implement handed on the draft PR ${pr}.`, steps: [{ say: "The PR has its body" }, report({ pr })] },
  { prompt: "Why is there a deposit?", steps: [{ say: "You wanted one" }] },
  { prompt: "Take bookings for tables", steps: [ask("Do visitors pay a deposit?", "Can they cancel?")] },
];

// Goes through the whole round and agrees with what the agent recommends.
async function answerRound(runTab: Locator, ...titles: string[]): Promise<void> {
  for (const [index, title] of titles.entries()) {
    await expect(runTab.getByText(`Settle this: ${title}`)).toBeVisible();
    await runTab.getByRole("button", { name: index === titles.length - 1 ? "Review" : "Next", exact: true }).click();
  }
  await runTab.getByRole("button", { name: "Agree with the rest" }).click();
  await runTab.getByRole("button", { name: "Send answers" }).click();
}

// The human types the command and from then on only answers questions.
test("a Simple run goes from /deliver to its summary", async ({ page, runTab, workspace }) => {
  writeScript(workspace, script);
  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver simple Take bookings for tables");
  await page.keyboard.press("Enter");

  await answerRound(runTab, "Do visitors pay a deposit?", "Can they cancel?");
  await expect(runTab.getByText(/Accepted\. The run moves on without you\./)).toBeVisible();
  const outline = runTab.getByRole("list", { name: "Run outline" }).getByRole("listitem");
  await expect(outline.nth(1)).toHaveText("Specnot started");
  goOn(workspace, "end Refine's turn");

  await expect(runTab.getByText("Spec started with")).toBeVisible();
  await expect(runTab.getByText(briefing, { exact: true })).toBeVisible();
  await answerRound(runTab, "Test it at the booking form?");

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
  await expect(child).toHaveText("Booking formrunning");
  await child.getByRole("button").click();
  await expect(runTab.getByText(/deliverer_skill/)).toBeVisible();
  await expect(runTab.getByText(/deliverer_(ask|report)/)).toHaveCount(0);
  await runTab.getByRole("button", { name: "Implement, running" }).click();
  await expect(outline.nth(3)).toHaveText(/^Implementrunning/);
  goOn(workspace, "build");

  // Nothing is asked from here on, so the last stage may be over before the test looks.
  await expect(runTab.getByText("The run is finished")).toBeVisible({ timeout: 20_000 });
  await expect(runTab.getByText("PR started with")).toBeVisible();
  await expect(runTab.getByText("The PR has its body")).toBeVisible();
  await expect(outline).toContainText(["Refine", "Spec", "Tickets", "Implement", "PR"]);
  await expect(outline.filter({ hasText: "not started" })).toHaveCount(0);
  await expect(child).toHaveText("Booking formfinished");

  await runTab.getByRole("textbox", { name: "Message agent..." }).fill("Why is there a deposit?");
  await page.keyboard.press("Enter");
  await expect(runTab.getByText("You wanted one")).toBeVisible();
  await expect(runTab.getByRole("link", { name: pr }).first()).toHaveAttribute("href", pr);
  await runTab.getByRole("link", { name: "Visitors cancel a table" }).click();
  await expect(page.getByText(`About ${tickets[1]?.reference}`)).toBeVisible();
});
