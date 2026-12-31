import { execFileSync } from "node:child_process";
import { cliOf, testWithOwnPaseo, writeScript } from "./proto-help";
const test = testWithOwnPaseo("proto");
test.describe.configure({ mode: "parallel", timeout: 40_000 });
test.use({ actionTimeout: 5000 });
const shots = new URL("../../../shots/", import.meta.url).pathname;
for (const [name, worktree, phone, files] of [["files", true, false, true], ["image", true, false, true], ["ok", true, false, false]] as const)
test(name, async ({ page, workspace, instance }) => {
  const shot = (n: string) => page.screenshot({ path: `${shots}${name}-${n}.png` });
  execFileSync("git", ["-C", workspace.path, "commit", "--allow-empty", "-m", "x"]);
  if (!worktree) execFileSync("git", ["-C", workspace.path, "branch", "-m", "main"]);
  writeScript(workspace, [{ prompt: "Visitors book", steps: [{ tool: "deliverer_ask", input: { questions: [{ title: "Q", body: "Biggest?", recommended: "Ten" }] } }] }]);
  page.on("console", (m) => { if (/PROTO|lugin/.test(m.text())) console.log(name, "CONSOLE", m.text().slice(0, 400)); });
  await page.getByRole("button", { name: "New workspace", exact: true }).first().click();
  await page.waitForTimeout(1500);
  await shot("0");
  const box = page.getByRole("textbox").last();
  await page.getByRole("button", { name: /^Select model/ }).first().click();
  await page.waitForTimeout(700);
  await page.getByText(/fake/i).last().click();
  await page.waitForTimeout(700);
  const small = page.getByText(/^small$/i).last();
  if (await small.count()) await small.click();
  await page.waitForTimeout(500);
  await shot("1");
  if (phone) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(800);
    await box.fill("Visitors book a table");
    await page.getByRole("button", { name: /^Select model/ }).first().click();
    await page.waitForTimeout(700);
    await shot("sheet");
    await page.getByRole("button", { name: "Deliver", exact: true }).last().click();
    await page.waitForTimeout(700);
    await shot("sheet-pressed");
    console.log("phone text", await box.innerText());
    console.log("phone buttons", (await page.getByRole("button").evaluateAll((a) => a.map((e) => e.getAttribute("aria-label") ?? e.textContent))).join(" | "));
  }
  if (worktree) {
    await page.getByRole("button", { name: "Workspace isolation" }).click();
    await page.waitForTimeout(500);
    await page.getByText("New worktree", { exact: true }).last().click();
    await page.waitForTimeout(500);
  }
  if (files) {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add attachment" }).click();
    await page.waitForTimeout(500);
    await shot("menu");
    await page.getByText(/upload|file|image/i).last().click();
    await (await chooser).setFiles(name === "files" ? { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("hi") } : { name: "a.png", mimeType: "image/png", buffer: await page.screenshot() });
    await page.waitForTimeout(700);
  }
  await box.fill("/deliver Visitors book a table");
  await page.waitForTimeout(500);
  await shot("2");
  await page.getByRole("button", { name: "Create", exact: true }).click({ timeout: 5000 });
  await page.waitForTimeout(4000);
  await shot("3");
  console.log(name, JSON.stringify(await cliOf(instance, "ls", "-a")).slice(0, 300));
  console.log(name, execFileSync(process.execPath, ["dev/paseo.ts", "--instance", instance, "logs"]).toString().split("\n").filter((l) => /PROTO/.test(l)).map((l) => l.slice(0, 1100)).join("\n"));
});
