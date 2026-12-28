import type { Locator, Page } from "@playwright/test";
import type { Step } from "../../dev/fake-script";
import { expect } from "./test";

// Steps of an agent of a run, and what the human does. The whole runs are played with them.

// The answers are recognised by the question's title, which their message repeats.
export const ask = (...titles: string[]): Step => ({
  tool: "deliverer_ask",
  input: { questions: titles.map((title) => ({ title, body: `Settle this: ${title}`, recommended: "Yes" })) },
});

export const REVIEWERS = "Who should review?";
export const NOBODY = "Nobody, merge it";

// Ship's round. The body tells one from the next.
export const askReviewers = (body: string): Step => ({
  tool: "deliverer_ask",
  input: {
    questions: [
      { title: REVIEWERS, body, options: [{ label: NOBODY }, { label: "I left comments" }], recommended: NOBODY },
    ],
  },
});

export const publish = (...files: string[]): Step => ({
  shell: `for file in ${files.join(" ")}; do mkdir -p "$(dirname "$file")" && echo "# About $file" > "$file"; done && git add . && git commit --quiet --message "Add ${files.length} files"`,
});

export const report = (input: object): Step => ({ tool: "deliverer_report", input: { ...input } });

// Types the command in the message box of a new agent.
export async function deliver(page: Page, args: string): Promise<void> {
  await page.keyboard.press("Control+Shift+A");
  await page.getByRole("textbox").fill(`/deliver ${args}`);
  await page.keyboard.press("Enter");
}

// Goes through the whole round and agrees with what the agent recommends.
export async function answerRound(runTab: Locator, ...titles: string[]): Promise<void> {
  for (const [index, title] of titles.entries()) {
    await expect(runTab.getByText(`Settle this: ${title}`)).toBeVisible();
    await runTab.getByRole("button", { name: index === titles.length - 1 ? "Review" : "Next", exact: true }).click();
  }
  await runTab.getByRole("button", { name: "Agree with the rest" }).click();
  await runTab.getByRole("button", { name: "Send answers" }).click();
}
