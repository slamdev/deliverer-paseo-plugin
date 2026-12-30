import type { Script } from "../../dev/fake-script";
import { deliver } from "./play-run";
import { expect, goOn, test, writeScript } from "./test";

const script: Script = [
  { prompt: "Look at the menu", steps: [{ say: "I begin" }, { wait: "never" }] },
  {
    prompt: "Take bookings for tables",
    steps: [
      {
        tool: "create_agent",
        input: {
          title: "Menu",
          provider: "fake/large",
          settings: { modeId: "default" },
          initialPrompt: "Look at the menu",
        },
        save: "child",
      },
      { say: "It hangs" },
      { wait: "go on" },
      { tool: "kill_agent", input: { agentId: "{{child.agentId}}" } },
      { say: "I do it myself" },
      { wait: "never" },
    ],
  },
];

// Paseo calls no hook for the end of its turn, only the one for its closing.
test("a child agent that its parent ends in the middle of a turn shows as stopped", async ({
  page,
  runTab,
  workspace,
}) => {
  writeScript(workspace, script);
  await deliver(page, "Take bookings for tables");
  const outline = runTab.getByRole("group", { name: "Run outline" });
  const child = outline.getByRole("button", { name: /^Menu,/ });
  await expect(child).toHaveAccessibleName("Menu, running");
  await expect(runTab.getByText("It hangs")).toBeVisible();
  goOn(workspace, "go on");
  await expect(runTab.getByText("I do it myself")).toBeVisible();
  // Sooner than the plugin ends the turn of an agent that was closed otherwise.
  await expect(child).toHaveAccessibleName("Menu, stopped", { timeout: 15_000 });
  await expect(outline.getByRole("button", { name: /^Refine,/ })).toHaveAccessibleName("Refine, running");
});
