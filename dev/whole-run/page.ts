import path from "node:path";
import { chromium, type Locator } from "@playwright/test";
import { type Question, shownOptions } from "../../shared/questions.ts";
import { reasonOf } from "../../shared/reason-of.ts";
import type { HumanAnswer } from "../made-up-human.ts";
import { openWorkspace } from "../open-workspace.ts";
import { type Notes, say } from "./notes.ts";

const PRESS_TIMEOUT_MS = 30_000;
// A page shows what the stored run already has a moment later.
const SHOWN_TIMEOUT_MS = 10_000;

/** The Run tab in a browser. All that the human does in a run goes through here, and fails if it can't be pressed. */
export interface RunPage {
  // Fails with the reasons if the start is refused.
  submit(command: string): Promise<void>;
  // `agent` is the name of the one that asks, and `picture` how the screenshots of the round are called.
  answer(agent: string, questions: Question[], answers: HumanAnswer[], picture: string): Promise<void>;
  // Allows the permission prompt that an agent of this name shows.
  allow(agent: string): Promise<void>;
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
  const outline = runTab.getByRole("list", { name: "Run outline" });
  const button = (name: string) => runTab.getByRole("button", { name, exact: true });

  async function press(kind: Parameters<Notes["press"]>[0], did: string, act: () => Promise<unknown>): Promise<void> {
    try {
      await act();
    } catch (error) {
      // The rest of what Playwright says is a log of its tries.
      const [why] = reasonOf(error).split("\n");
      throw new Error(`This could not be done in the page: ${did}. ${why}`, { cause: error });
    }
    notes.press(kind, did);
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

  // Opens the chat of an agent with this name in which `wanted` is, unless it is the one that the Run tab shows.
  async function showChat(agent: string, wanted: Locator): Promise<void> {
    // The rest of the button's name says what the agent is doing.
    const chats = outline.locator(`[aria-label^=${JSON.stringify(`${agent}, `)}]`);
    if ((await isShown(chats.and(page.locator('[aria-current="true"]')).first())) && (await isShown(wanted))) return;
    // Several child agents can have the same name.
    for (const chat of await chats.all()) {
      await press("open chat", `Opened the chat of "${agent}"`, () => chat.click());
      if (await isShown(wanted)) return;
    }
    throw new Error(`The Run tab does not show what "${agent}" waits for`);
  }

  async function answerQuestion(question: Question, answer: HumanAnswer, at: string, next: string): Promise<void> {
    const { title, multiple } = question;
    await runTab.getByText(`${at}: ${title}`, { exact: true }).waitFor();
    const labels = shownOptions(question).map(({ label }) => label);
    const group = runTab.getByRole(multiple ? "group" : "radiogroup", { name: title, exact: true });
    // A second press on an option takes it back.
    for (const label of new Set(answer.pick)) {
      // By its position, because its accessible name also holds its detail.
      const option = group.getByRole(multiple ? "checkbox" : "radio").nth(labels.indexOf(label));
      await press("answer", `${title}: picked "${label}"`, () => option.click());
    }
    if (answer.text.trim() !== "") {
      const ownWords = runTab.getByRole("textbox", { name: `Own words: ${title}`, exact: true });
      await press("answer", `${title}: wrote "${answer.text}"`, () => ownWords.fill(answer.text));
    }
    await press("answer", `${title}: pressed "${next}"`, () => button(next).click());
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
    async answer(agent, questions, answers, picture) {
      const first = runTab.getByRole("tab", { name: `Question 1: ${questions[0]?.title}`, exact: true });
      await showChat(agent, first);
      await tryPicture(`${picture}-asked`);
      for (const [index, question] of questions.entries()) {
        const next = index === questions.length - 1 ? "Review" : "Next";
        await answerQuestion(question, answers[index]!, `${index + 1} of ${questions.length}`, next);
      }
      await press("answer", 'Pressed "Send answers"', async () => {
        await button("Send answers").waitFor();
        await tryPicture(`${picture}-answered`);
        await button("Send answers").click();
      });
    },
    async allow(agent) {
      const accept = runTab.getByTestId("permission-request-accept").first();
      await showChat(agent, accept);
      await press("allow", `Allowed what "${agent}" asked permission for`, () => accept.click());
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
