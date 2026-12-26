import type { Script } from "../../dev/fake-script";
import { reloadPlugin, restartPaseo } from "./paseo";
import { ask, deliver, report } from "./play-run";
import { cliOf, expect, goOn, testWithOwnPaseo, writeScript } from "./test";

const test = testWithOwnPaseo("restarts");

const sayDone = [{ say: "I go on" }];
const titles = ["How late a table can be cancelled", "The largest party"];

const script: Script = [
  // What the plugin sends, and what Paseo itself does.
  { prompt: "A restart of Paseo cut off your last turn.", steps: sayDone },
  { prompt: "Resume working.", steps: sayDone },
  { prompt: 'source-agent-title="Look at the menu"', steps: [{ say: "The menu is clear" }] },
  { prompt: "Read the menu", steps: [{ say: "I read" }, { wait: "never" }] },
  {
    prompt: "Answers to round 1 (2 of 2)",
    steps: [report({ briefing: "https://github.com/slamdev/booking/issues/1" })],
  },
  { prompt: "## Your input\n\nhttps://", steps: [{ say: "I write the spec" }, { wait: "never" }] },
  {
    prompt: "Visitors book a table",
    steps: [
      { shell: "git commit --quiet --allow-empty -m Start" },
      {
        tool: "create_agent",
        input: {
          title: "Look at the menu",
          provider: "fake/large",
          settings: { modeId: "default" },
          initialPrompt: "Read the menu",
        },
      },
      ask(...titles),
      { say: "Two questions wait for you" },
      { wait: "never" },
    ],
  },
];

for (const [who, resume, text] of [
  ["the plugin", false, "A restart of Paseo cut off your last turn."],
  ["Paseo itself", true, "Resume working."],
] as const) {
  test(`a run goes on after a restart of Paseo, continued by ${who}`, async ({ page, runTab, workspace, instance }) => {
    writeScript(workspace, script);
    await deliver(page, "simple Visitors book a table");
    const outline = runTab.getByRole("list", { name: "Run outline" });
    const child = outline.getByRole("button", { name: /^Look at the menu,/ });
    await expect(child).toHaveAccessibleName("Look at the menu, running");
    await expect(runTab.getByText("Two questions wait for you")).toBeVisible();
    const firstAnswer = runTab.getByRole("textbox", { name: `Own words: ${titles[0]}` });
    await firstAnswer.fill("In the morning");
    await runTab.getByRole("button", { name: "Next", exact: true }).click();
    await expect(runTab.getByText(`Settle this: ${titles[1]}`)).toBeVisible();

    restartPaseo(instance, { resume });
    // Without this, the page could show what it had kept.
    await page.reload();
    await expect(child).toHaveAccessibleName("Look at the menu, finished");
    // The sheet opens at the first question without an answer.
    await expect(runTab.getByText(`2 of 2: ${titles[1]}`)).toBeVisible();
    await runTab.getByRole("button", { name: "Back", exact: true }).click();
    await expect(firstAnswer).toHaveValue("In the morning");
    await runTab.getByRole("button", { name: "Next", exact: true }).click();
    await runTab.getByRole("button", { name: "Review", exact: true }).click();
    await runTab.getByRole("button", { name: "Agree with the rest" }).click();
    await runTab.getByRole("button", { name: "Send answers" }).click();
    await expect(outline.getByRole("button", { name: "Refine, finished" })).toBeVisible();
    await expect(outline.getByRole("button", { name: "Spec, running" })).toBeVisible();

    const agents = await cliOf<{ id: string; name: string; workspaceId: string }[]>(
      instance,
      "ls",
      "--global",
      "--background",
    );
    const own = agents.filter(({ workspaceId }) => workspaceId === workspace.id);
    const continued = await Promise.all(
      own.map(async ({ id, name }) => {
        const { items } = await cliOf<{ items: { type: string; text?: string }[] }>(instance, "logs", id);
        const heard = items.filter(({ type }) => type === "user_message").map((item) => item.text ?? "");
        const anyone = ["A restart of Paseo cut off", "Resume working."];
        return [
          name,
          heard.filter((one) => anyone.some((start) => one.includes(start))).map((one) => one.includes(text)),
        ];
      }),
    );
    expect(Object.fromEntries(continued)).toMatchObject({ Refine: [true], "Look at the menu": [true] });
  });
}

for (const [what, interrupt] of [
  ["a restart of Paseo", (instance: string) => restartPaseo(instance, { resume: false })],
  ["a reload of the plugin", reloadPlugin],
] as const) {
  test(`a page that stays open follows its run through ${what}`, async ({ page, runTab, workspace, instance }) => {
    writeScript(workspace, [
      // Only a restart cuts the turn off that waits.
      { prompt: "A restart of Paseo cut off your last turn.", steps: [ask(...titles)] },
      { prompt: "Visitors book a table", steps: [{ say: "I read" }, { wait: "ask" }, ask(...titles)] },
    ]);
    await deliver(page, "simple Visitors book a table");
    const row = page.getByRole("button", { name: workspace.title, exact: true });
    await expect(row.getByText("Refine", { exact: true })).toBeVisible();
    await expect(runTab.getByText("I read")).toBeVisible();
    // Also one that shows for a moment only.
    const errors = await page.evaluateHandle(() => {
      const seen: string[] = [];
      new MutationObserver(() => {
        const { innerText } = document.body;
        if (innerText.includes("Could not load the run")) seen.push(innerText);
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
      return seen;
    });

    interrupt(instance);
    goOn(workspace, "ask");
    await expect(runTab.getByText(`Settle this: ${titles[0]}`)).toBeVisible();
    await expect(row.getByText("Refine · 2 questions", { exact: true })).toBeVisible();
    expect(await errors.jsonValue()).toEqual([]);
  });
}
