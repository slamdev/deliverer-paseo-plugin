import type { Script } from "../../dev/fake-script";
import { cli, expect, goOn, test, writeScript } from "./test";

const folder = ".scratch/booking";
const map = `${folder}/map.md`;
const ticket = (file: string, title: string, type: string) => ({
  reference: `${folder}/issues/${file}.md`,
  title,
  type,
});
const law = ticket("01-law", "What does the law ask?", "research");
const deposit = ticket("02-deposit", "Do visitors pay a deposit?", "grilling");
const cancel = ticket("03-cancel", "Until when can they cancel?", "grilling");
const reminder = ticket("04-reminder", "Is there a reminder?", "grilling");
const files = [map, ...[law, deposit, cancel, reminder].map(({ reference }) => reference)].join(" ");

const report = (input: object) => ({ tool: "deliverer_report", input: { ...input } });
const promptOf = ({ reference, title }: typeof law) => `with this ticket: ${reference} (${title}).`;

const script: Script = [
  {
    prompt: "**Which part is still unclear?**",
    steps: [
      {
        shell: `mkdir -p ${folder}/issues && for file in ${files}; do echo "# About $file" > "$file"; done && git add . && git commit --quiet --message "Chart the map"`,
      },
      report({ map, workable: [deposit, law, cancel, reminder] }),
    ],
  },
  { prompt: promptOf(law), steps: [{ wait: "close the research" }, report({ outcome: "closed", workable: [] })] },
  {
    prompt: promptOf(deposit),
    steps: [{ wait: "close the deposit" }, report({ outcome: "closed", workable: [cancel, reminder] })],
  },
  { prompt: promptOf(cancel), steps: [{ wait: "never" }] },
  { prompt: promptOf(reminder), steps: [{ say: "Shall I write to them the day before?" }, { wait: "never" }] },
  {
    prompt: "Take bookings for tables",
    steps: [
      {
        tool: "deliverer_ask",
        input: {
          questions: [{ title: "Which part is still unclear?", body: "What do we chart?", recommended: "The deposit" }],
        },
      },
    ],
  },
];

// Two of the tickets need the human at a time, and the research is done beside them.
test("a Complex run goes from /deliver to an agent for each workable ticket", async ({ page, runTab, workspace }) => {
  writeScript(workspace, script);
  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill("/deliver complex Take bookings for tables");
  await page.keyboard.press("Enter");

  await expect(runTab.getByText("Chart started with")).toBeVisible();
  await runTab.getByRole("button", { name: "Review", exact: true }).click();
  await runTab.getByRole("button", { name: "Agree with the rest" }).click();
  await runTab.getByRole("button", { name: "Send answers" }).click();

  const agents = async () => {
    const listed = await cli<{ name: string; workspaceId: string }[]>("ls", "--global", "--background");
    return listed.filter(({ workspaceId }) => workspaceId === workspace.id).map(({ name }) => name);
  };
  const outline = runTab.getByRole("list", { name: "Run outline" }).getByRole("listitem");
  const waiting = outline.filter({ hasText: "waits to start" });
  await expect(waiting).toHaveText([`${reminder.title}grilling · waits to start`]);
  const first = ["Chart", deposit.title, law.title, cancel.title];
  await expect.poll(agents, { timeout: 15_000 }).toEqual(expect.arrayContaining(first));
  expect(await agents()).toHaveLength(first.length);

  goOn(workspace, "close the research");
  goOn(workspace, "close the deposit");
  await expect(waiting).toHaveCount(0);
  await runTab.getByRole("button", { name: `${reminder.title}, grilling · running` }).click();
  await expect(runTab.getByText("Shall I write to them the day before?")).toBeVisible();
  await expect(runTab.getByText("Work the map started with")).toBeVisible();
  expect(await agents()).toHaveLength(first.length + 1);
});
