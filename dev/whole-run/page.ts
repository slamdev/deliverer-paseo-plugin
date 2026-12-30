import path from "node:path";
import { chromium, type Locator } from "@playwright/test";
import { type Answer, type Question, shownOptions } from "../../shared/questions.ts";
import { reasonOf } from "../../shared/reason-of.ts";
import type { HumanAnswer } from "../made-up-human.ts";
import { openWorkspace } from "../open-workspace.ts";
import { type Notes, say } from "./notes.ts";
import type { RunAgent } from "./stored-run.ts";

const PRESS_TIMEOUT_MS = 30_000;
// A page shows what the stored run already has a moment later.
const SHOWN_TIMEOUT_MS = 10_000;

type Shown = Pick<RunAgent, "name" | "buttons">;

/** An answer as the question sheet keeps it, with its picks in the order of the options. */
export const asKept = (question: Question, { pick, text }: HumanAnswer): Answer => ({
  picks: shownOptions(question)
    .map(({ label }) => label)
    .filter((label) => pick.includes(label)),
  text: text.trim() === "" ? "" : text,
});

/** The Run tab in a browser. All that the human does in a run goes through here, and fails if it can't be pressed. */
export interface RunPage {
  // Fails with the reasons if the start is refused.
  submit(command: string): Promise<void>;
  // Opens the chat of the agent that asks these questions, unless it is shown already.
  showRound(agent: Shown, questions: Question[]): Promise<void>;
  // Answers the shown questions from the first one on, as many as there are answers. What is there already stays.
  fillIn(questions: Question[], answers: HumanAnswer[]): Promise<void>;
  // What the shown questions have as their first answer.
  readFirstAnswer(questions: Question[]): Promise<Answer>;
  // Goes from the last question to the review of the answers, and then sends them.
  review(): Promise<void>;
  // Notes the id of the round that they answer.
  sendAnswers(round: string): Promise<void>;
  // Allows the permission prompt that this agent shows.
  allow(agent: Shown): Promise<void>;
  stopRun(): Promise<void>;
  // The names of the buttons in the run outline, each an agent with its state: "PR, running". None if it isn't shown.
  readOutline(): Promise<string[]>;
  // Saves what the page shows as `<name>.png`.
  takePicture(name: string): Promise<void>;
  // The same for a run that goes on without the screenshot.
  tryPicture(name: string): Promise<void>;
  close(): Promise<void>;
}

export async function openRunPage(
  url: string,
  workspace: { id: string; title: string },
  notes: Notes,
  pictures: string,
): Promise<RunPage> {
  // Chrome refuses to start its own sandbox as root.
  const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: process.getuid?.() !== 0 });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(PRESS_TIMEOUT_MS);
  // Paseo's own name for the place of a plugin's panel.
  const runTab = page.getByTestId("plugin-panel-safe-area");
  const outline = runTab.getByRole("group", { name: "Run outline" });
  const button = (name: string) => runTab.getByRole("button", { name, exact: true });

  async function press(
    kind: Parameters<Notes["press"]>[0],
    did: string,
    act: () => Promise<unknown>,
    round?: string,
  ): Promise<void> {
    try {
      await act();
    } catch (error) {
      // The rest of what Playwright says is a log of its tries.
      const [why] = reasonOf(error).split("\n");
      throw new Error(`This could not be done in the page: ${did}. ${why}`, { cause: error });
    }
    notes.press(kind, did, round);
  }

  const takePicture = async (name: string) => {
    await page.screenshot({ path: path.join(pictures, `${name}.png`) });
  };
  const tryPicture = (name: string) =>
    takePicture(name).catch((error: unknown) => say(`No screenshot ${name}: ${reasonOf(error).split("\n")[0]}`));

  const isShown = (wanted: Locator) =>
    wanted.waitFor({ timeout: SHOWN_TIMEOUT_MS }).then(
      () => true,
      () => false,
    );

  // Opens the chat of this agent in which `wanted` is, unless it is the one that the Run tab shows.
  async function showChat({ name, buttons }: Shown, wanted: Locator): Promise<void> {
    // The rest of the button's name says what the agent is doing.
    const chats = outline.locator(buttons.map((start) => `[aria-label^=${JSON.stringify(`${start}, `)}]`).join());
    const current = page.locator('[aria-current="true"]');
    await isShown(chats.first());
    // Another agent can ask the same, so `wanted` alone doesn't tell whose chat it is.
    if ((await chats.and(current).count()) > 0 && (await isShown(wanted))) return;
    // Several child agents can have the same name.
    for (const chat of await chats.all()) {
      await press("open chat", `Opened the chat of "${name}"`, () => chat.click());
      if ((await isShown(chat.and(current))) && (await isShown(wanted))) return;
    }
    throw new Error(`The Run tab does not show what "${name}" waits for`);
  }

  const tabOfFirst = ([first]: Question[]) =>
    runTab.getByRole("tab", { name: `Question 1: ${first?.title}`, exact: true });
  const headingOf = (questions: Question[], index: number) =>
    runTab.getByText(`${index + 1} of ${questions.length}: ${questions[index]?.title}`, { exact: true });

  // The question sheet opens at the first question without an answer.
  async function goToFirst(questions: Question[]): Promise<void> {
    if (await headingOf(questions, 0).isVisible()) return;
    await press("answer", "Went back to the first question", () => tabOfFirst(questions).click());
    await headingOf(questions, 0).waitFor();
  }

  function fieldsOf(question: Question) {
    const { title, multiple } = question;
    const group = runTab.getByRole(multiple ? "group" : "radiogroup", { name: title, exact: true });
    return {
      // By its position, because its accessible name also holds its detail.
      options: shownOptions(question).map(({ label }, index) => ({
        label,
        option: group.getByRole(multiple ? "checkbox" : "radio").nth(index),
      })),
      ownWords: runTab.getByRole("textbox", { name: `Own words: ${title}`, exact: true }),
    };
  }

  async function answerQuestion(question: Question, answer: HumanAnswer): Promise<void> {
    const { title } = question;
    const { picks, text } = asKept(question, answer);
    const { options, ownWords } = fieldsOf(question);
    for (const { label, option } of options) {
      // A second press on an option takes it back.
      if (!picks.includes(label) || (await option.isChecked())) continue;
      await press("answer", `${title}: picked "${label}"`, () => option.click());
    }
    if (text !== "" && (await ownWords.inputValue()) !== text) {
      await press("answer", `${title}: wrote "${text}"`, () => ownWords.fill(text));
    }
  }

  try {
    await openWorkspace(page, url, workspace);
  } catch (error) {
    await browser.close();
    throw error;
  }

  return {
    async submit(command) {
      await page.keyboard.press("Control+Shift+A");
      await press("submit", `Submitted "${command}"`, async () => {
        await page.getByRole("textbox").fill(command);
        await page.keyboard.press("Enter");
      });
      const refused = runTab.getByText("The run did not start", { exact: true });
      const started = outline.getByRole("listitem").first();
      // The plugin's client part waits up to 30 seconds for the answer.
      await started
        .or(refused)
        .first()
        .waitFor({ timeout: 2 * PRESS_TIMEOUT_MS });
      if (await refused.isVisible()) throw new Error(`The start was refused:\n${await runTab.innerText()}`);
    },
    showRound: (agent, questions) => showChat(agent, tabOfFirst(questions)),
    async fillIn(questions, answers) {
      await goToFirst(questions);
      for (const [index, answer] of answers.entries()) {
        const question = questions[index]!;
        if (index > 0) await press("answer", 'Pressed "Next"', () => button("Next").click());
        await headingOf(questions, index).waitFor();
        await answerQuestion(question, answer);
      }
    },
    async readFirstAnswer(questions) {
      await goToFirst(questions);
      const { options, ownWords } = fieldsOf(questions[0]!);
      const picks: string[] = [];
      for (const { label, option } of options) if (await option.isChecked()) picks.push(label);
      return { picks, text: await ownWords.inputValue() };
    },
    async review() {
      await press("answer", 'Pressed "Review"', () => button("Review").click());
      await button("Send answers").waitFor();
    },
    sendAnswers: (round) => press("answer", 'Pressed "Send answers"', () => button("Send answers").click(), round),
    async allow(agent) {
      const accept = runTab.getByTestId("permission-request-accept").first();
      await showChat(agent, accept);
      await press("allow", `Allowed what "${agent.name}" asked permission for`, () => accept.click());
    },
    async stopRun() {
      await press("stop", 'Pressed "Stop run"', async () => {
        await button("Run controls").click();
        await runTab.getByRole("menuitem", { name: "Stop run", exact: true }).click();
      });
    },
    readOutline: () =>
      outline
        .getByRole("button")
        .evaluateAll((buttons) => buttons.map((one) => one.getAttribute("aria-label") ?? ""))
        // A page that is lost ends a run only at the next press.
        .catch(() => []),
    takePicture,
    tryPicture,
    close: () => browser.close(),
  };
}
