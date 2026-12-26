// PROTOTYPE, throwaway. Types /deliver and follows the run: node dev/prototype-path.ts <url> <folder> <wide|phone> <workspace id> <case>
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const [url = "", folder = "", size = "wide", workspace = "", kind = "simple", ...text] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: false });
const context = await browser.newContext({
  viewport: size === "wide" ? { width: 1440, height: 900 } : { width: 390, height: 844 },
  colorScheme: size === "wide" ? "light" : "dark",
});
context.setDefaultTimeout(8000);
const page = await context.newPage();
page.on("pageerror", (error) => console.log("pageerror", error.message));
const shot = async (name: string) => {
  // The machine's name does not belong in a picture.
  await page.evaluate(`(() => {
    const w = document.createTreeWalker(document.body, 4);
    while (w.nextNode()) if (w.currentNode.data.includes("workstation-")) w.currentNode.data = "my-computer";
  })()`);
  await page.screenshot({ path: `${folder}/${size}-path-${kind}-${name}.png` });
};
const type = async (command: string) => {
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.fill(command);
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
};
try {
  await page.goto(url);
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await page.waitForTimeout(500);
  const server = /srv_\w+/.exec(page.url())?.[0];
  await page.goto(`${url}/h/${server}/workspace/${workspace}`);
  await page.waitForTimeout(1500);
  console.log(page.url());
  await page
    .getByRole("button", { name: /^(New )?Agent/ })
    .first()
    .click();
  await page.waitForTimeout(700);
  await shot("0-before");
  if (kind === "simple") {
    await type("/deliver simple Visitors leave their address to get the newsletter. " + text.join(" "));
    await page.waitForTimeout(500);
    await shot("1-starting");
    await page.getByText("1 of 5: ").waitFor({ timeout: 15000 });
    await page.waitForTimeout(600);
    await shot("2-first-chat");
    await page.getByRole("radio").first().click();
    for (let i = 0; i < 5; i++)
      await page.getByRole("button", { name: i === 4 ? "Review" : "Next", exact: true }).click();
    await page.getByRole("button", { name: "Agree with the rest" }).click();
    await shot("3-review");
    await page.getByRole("button", { name: "Send answers" }).click();
    await page.getByText("1 of 1: ").waitFor();
    await shot("4-round-2");
    await page.getByText(/^(Chat|Reply in the chat)$/).click();
    await type("Does the failed mail go to support too?");
    await page.getByText("You wrote:").waitFor();
    await shot("5-replied");
    await page.getByRole("button", { name: "Back to the questions" }).click();
    await page.getByRole("radio").first().click();
    await page.getByRole("button", { name: "Review", exact: true }).click();
    await page.getByRole("button", { name: "Send answers" }).click();
    await page.getByText("I turn the briefing into a spec.").waitFor({ timeout: 15000 });
    await page.waitForTimeout(500);
    await shot("6-next-stage");
    if (size === "phone") {
      await page.getByRole("button", { name: "Back to the run" }).click();
      await shot("6b-list");
    }
    await page.getByRole("button", { name: /^Refine, / }).click();
    await page.waitForTimeout(900);
    await shot("7-earlier");
    await type("Which day did we settle on?");
    await page.getByText("Which day did we settle on?").first().waitFor();
    await page.waitForTimeout(9000);
    await shot("8-run-moved-on");
  } else {
    await type(
      kind === "noroute"
        ? "/deliver Visitors leave their address to get the newsletter."
        : "/deliver complex Visitors leave their address.",
    );
    await page.waitForTimeout(2200);
    await shot("1");
  }
} catch (error) {
  console.log(size, kind, String(error).slice(0, 700));
  await shot("error");
}
await browser.close();
