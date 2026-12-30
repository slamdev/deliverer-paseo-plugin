import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { retryRpc, runSubscription, type RunView, startRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import { expect, fake, settings, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const small = { ...fake, model: "small", thinking: "high" };
const child = { provider: "fake/small", settings: { modeId: "auto", thinkingOptionId: "high" } };

const uses = { provider: "fake", model: "small", thinking: "high" };
const large = { provider: "fake", model: "large" };

const test = base.extend<{
  refine: Agent;
  // What a Run tab that is opened now shows of a stage.
  shown: (stage: string) => RunView["stages"][number] | undefined;
  // What it names on the line of a stage.
  named: (stage?: string) => unknown;
}>({
  refine: async ({ paseo, workspaceId }, use) => {
    paseo.settings = settings({ default: small });
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
  shown: async ({ paseo, workspaceId }, use) =>
    use((stage) => {
      const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
      return events.at(-1)?.run?.stages.find(({ name }) => name === stage);
    }),
  named: async ({ shown }, use) => use((stage = "Refine") => shown(stage)?.stats?.uses),
});

test("a stage and its agent tell what the agent uses, and a stage that has not started tells nothing", async ({
  refine,
  shown,
}) => {
  const stats = { uses: [uses] };
  await expect.poll(() => shown("Refine")).toMatchObject({ stats, agents: [{ id: refine.id, stats }] });
  expect(shown("Spec")).not.toHaveProperty("stats");
});

// The human can also switch it in the agent's chat.
test("an open Run tab hears what really runs, instead of what was chosen", async ({ paseo, workspaceId, refine }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  refine.workWith({ model: "small-2", thinkingOptionId: "max" });
  const now = () => events.at(-1)?.run?.stages[0]?.stats?.uses;
  await expect.poll(now).toEqual([{ provider: "fake", model: "small-2", thinking: "max" }]);
  refine.workWith({ model: "tiny", thinkingOptionId: null });
  await expect.poll(now).toEqual([{ provider: "fake", model: "tiny" }]);
});

// Claude names the model that it chose itself only with its first answer, and after a restart only with the next one.
test("the model that ran last stays while Paseo names none", async ({ paseo, workspaceId, refine, named }) => {
  paseo.settings = settings({ default: { ...fake, model: null } });
  await refine.callTool("deliverer_report", { briefing: "https://github.com/slamdev/newsletter/issues/7" });
  refine.endTurn();
  const spec = await paseo.waitForAgent("Spec");
  await expect.poll(() => named("Spec")).toEqual([{ provider: "fake" }]);
  spec.workWith({ model: "large" });
  await expect.poll(() => named("Spec")).toEqual([large]);
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  spec.workWith({ model: null, thinkingOptionId: "high" });
  await expect
    .poll(() => events.at(-1)?.run?.stages.find(({ name }) => name === "Spec")?.stats?.uses)
    .toEqual([{ ...large, thinking: "high" }]);
});

test("a stage names what its stage agents use, each once, and not what their child agents use", async ({
  paseo,
  refine,
  shown,
  named,
}) => {
  const explorer = await refine.createChild({ title: "Explore", ...child });
  const reader = await explorer.createChild({ title: "Read", ...child });
  explorer.workWith({ model: "tiny" });
  reader.workWith({ thinkingOptionId: "max" });
  const replace = async (agent: Agent) => {
    const before = paseo.agents.length;
    await paseo.plugin.call(retryRpc, { agentId: agent.id, withAnswers: false, corrections: [] });
    await expect.poll(() => paseo.agents.length).toBe(before + 1);
    return paseo.agents.at(-1)!;
  };
  await expect
    .poll(() => shown("Refine")?.agents[0]?.children)
    .toMatchObject([
      { name: "Explore", stats: { uses: [{ ...uses, model: "tiny" }] } },
      { name: "Read", stats: { uses: [{ ...uses, thinking: "max" }] } },
    ]);
  expect(named()).toEqual([uses]);

  paseo.settings = settings({ default: fake });
  const second = await replace(refine);
  await expect.poll(() => named()).toEqual([uses, large]);
  await replace(second);
  await expect.poll(() => shown("Refine")?.agents.map(({ stats }) => stats?.uses)).toEqual([[uses], [large], [large]]);
  expect(named()).toEqual([uses, large]);
});

const fileOf = (dataDir: string, workspaceId: string) => path.join(dataDir, "runs", `${workspaceId}.json`);

test("what an agent uses is there after a restart, in a run whose format number stays", async ({
  paseo,
  workspaceId,
  refine,
  named,
}) => {
  refine.workWith({ model: "tiny" });
  await expect.poll(() => named()).toEqual([{ ...uses, model: "tiny" }]);
  // Paseo can't tell it anew.
  paseo.cannotLookUp = refine;
  await paseo.restart();
  expect(named()).toEqual([{ ...uses, model: "tiny" }]);
  expect(JSON.parse(readFileSync(fileOf(paseo.dataDir, workspaceId), "utf8"))).toMatchObject({ format: 1 });
});

test("an agent from before the update tells what it uses once Paseo has told that", async ({
  paseo,
  workspaceId,
  refine,
  named,
}) => {
  await expect.poll(() => named()).toEqual([uses]);
  paseo.cannotLookUp = refine;
  await paseo.reloadPlugin(() => {
    const file = fileOf(paseo.dataDir, workspaceId);
    const run = JSON.parse(readFileSync(file, "utf8"));
    delete run.agents[0].uses;
    writeFileSync(file, JSON.stringify(run));
  });
  expect(named()).toBeUndefined();
  paseo.cannotLookUp = undefined;
  await paseo.reloadPlugin();
  await expect.poll(() => named()).toEqual([uses]);
});

test("a child agent that Paseo created without the plugin tells what it uses", async ({ paseo, refine, shown }) => {
  const added = () => shown("Refine")?.agents[0]?.children;
  await paseo.reloadPlugin(() => refine.createChild({ title: "Explore", ...child }));
  await expect.poll(added).toMatchObject([{ stats: { uses: [uses] } }]);

  // Now one that is there only once the plugin has looked, and before Paseo calls its hooks.
  let createNow = () => {};
  paseo.createTakes = new Promise((resolve) => (createNow = resolve));
  await paseo.reloadPlugin(
    () => void refine.createChild({ title: "Read", ...child }),
    () => createNow(),
  );
  await expect.poll(added).toMatchObject([{ name: "Explore" }, { name: "Read", stats: { uses: [uses] } }]);
});

test("an older answer of Paseo doesn't replace what it told since", async ({ paseo, refine, named }) => {
  await expect.poll(() => named()).toEqual([uses]);
  await paseo.reloadPlugin();
  let answerNow = () => {};
  paseo.lookUpTakes = new Promise((resolve) => (answerNow = resolve));
  // The plugin's second look after a start comes after half a second.
  await new Promise((resolve) => setTimeout(resolve, 700));
  refine.workWith({ model: "tiny" });
  await expect.poll(() => named()).toEqual([{ ...uses, model: "tiny" }]);
  answerNow();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(named()).toEqual([{ ...uses, model: "tiny" }]);
});
