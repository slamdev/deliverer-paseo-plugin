import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import {
  continueRunRpc,
  type Cost,
  retryRpc,
  runSubscription,
  type RunView,
  startRunRpc,
  stopRunRpc,
  type StatsView,
  type Times,
} from "../../shared/run";
import type { StoredAgent } from "../../server/run-store";
import { setResultRpc } from "../../shared/set-result";
import { human } from "./stand-in/accounts";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { expect, fake, settings, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const small = { ...fake, model: "small", thinking: "high" };
const child = { provider: "fake/small", settings: { modeId: "auto", thinkingOptionId: "high" } };

const uses = { provider: "fake", model: "small", thinking: "high" };
const large = { provider: "fake", model: "large" };

type Stage = RunView["stages"][number];
const linesOf = (stage?: Stage) => [stage, ...(stage?.agents.flatMap((agent) => [agent, ...agent.children]) ?? [])];

function statsAbove(paseo: Paseo, workspaceId: string): (StatsView | undefined)[] {
  const run = paseo.plugin.watch(runSubscription, { workspaceId }).events.at(-1)?.run;
  const { Plan, Build, Ship } = run?.phaseStats ?? {};
  return [run?.stats, Plan, Build, Ship];
}

const fileOf = (paseo: Paseo, workspaceId: string) => path.join(paseo.dataDir, "runs", `${workspaceId}.json`);

function storedRun(paseo: Paseo, workspaceId: string) {
  return JSON.parse(readFileSync(fileOf(paseo, workspaceId), "utf8"));
}

type Stored = Pick<
  StoredAgent,
  "startedAt" | "endedAt" | "turns" | "uses" | "cost" | "costFell" | "costLacks" | "turnHasEnded"
>;

// What another version of the plugin would have left out of the run's file. Only while the plugin is off.
function forget(paseo: Paseo, workspaceId: string, ...names: (keyof Stored)[]): void {
  const run = storedRun(paseo, workspaceId);
  for (const agent of run.agents) {
    for (const one of [agent, ...agent.children]) for (const name of names) delete one[name];
  }
  writeFileSync(fileOf(paseo, workspaceId), JSON.stringify(run));
}

// As a version stored it that knew no stats.
const forgetStats = (paseo: Paseo, workspaceId: string) =>
  forget(paseo, workspaceId, "startedAt", "endedAt", "turns", "uses", "cost", "costFell", "costLacks", "turnHasEnded");

const test = base.extend<{
  refine: Agent;
  // What a Run tab that is opened now shows of a stage.
  shown: (stage: string) => Stage | undefined;
  // What it names on the line of a stage.
  named: (stage?: string) => unknown;
  // The times on the line of a stage, then on those of its agents, each before its child agents.
  times: (stage?: string) => (Times | undefined)[];
  // The costs of the same lines.
  costs: (stage?: string) => (Cost | undefined)[];
  // Those of the whole run, then those of the phases Plan, Build and Ship.
  timesAbove: () => (Times | undefined)[];
  // The costs of the same.
  costsAbove: () => (Cost | undefined)[];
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
  times: async ({ shown }, use) => use((stage = "Refine") => linesOf(shown(stage)).map((line) => line?.stats?.times)),
  costs: async ({ shown }, use) => use((stage = "Refine") => linesOf(shown(stage)).map((line) => line?.stats?.cost)),
  timesAbove: async ({ paseo, workspaceId }, use) =>
    use(() => statsAbove(paseo, workspaceId).map((stats) => stats?.times)),
  costsAbove: async ({ paseo, workspaceId }, use) =>
    use(() => statsAbove(paseo, workspaceId).map((stats) => stats?.cost)),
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
  expect(storedRun(paseo, workspaceId)).toMatchObject({ format: 1 });
});

test("an agent from before the update tells what it uses once Paseo has told that", async ({
  paseo,
  workspaceId,
  refine,
  named,
}) => {
  await expect.poll(() => named()).toEqual([uses]);
  paseo.cannotLookUp = refine;
  await paseo.reloadPlugin(() => forgetStats(paseo, workspaceId));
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

test("a child agent that the plugin finds late brings the cost that Paseo told before", async ({
  paseo,
  refine,
  costs,
}) => {
  let createNow = () => {};
  paseo.createTakes = new Promise((resolve) => (createNow = resolve));
  await paseo.reloadPlugin(
    () =>
      void refine.createChild({ title: "Explore", ...child }).then((explorer) => {
        explorer.tellCost(2);
        explorer.endTurn();
      }),
    () => createNow(),
  );
  await expect.poll(() => costs()).toEqual([all(2), all(2), all(2)]);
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

const minutes = (count: number) => count * 60;
const time = (working: number, elapsed: number): Times => ({ working, elapsed });
const briefing = { briefing: "https://github.com/slamdev/newsletter/issues/7" };

test("waiting between turns counts in the elapsed time alone, and both are rounded down", async ({
  refine,
  times,
  pass,
}) => {
  await pass(0);
  await pass(minutes(4));
  refine.endTurn();
  await pass(minutes(10));
  refine.startTurn();
  await refine.askPermission({ kind: "tool", name: "Bash" });
  // An open permission prompt is part of its turn.
  await pass(minutes(2) + 50);
  expect(times()).toEqual([time(6, 16), time(6, 16)]);
});

test("parallel turns count once, and an agent counts its child agents at every depth", async ({
  refine,
  times,
  pass,
}) => {
  await pass(minutes(1));
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(2));
  const reader = await explorer.createChild({ title: "Read", ...child });
  const looker = await reader.createChild({ title: "Look", ...child });
  const counter = await refine.createChild({ title: "Count", ...child });
  refine.endTurn();
  explorer.endTurn();
  await pass(minutes(4));
  counter.endTurn();
  await pass(minutes(8));
  reader.endTurn();
  await pass(minutes(16));
  looker.endTurn();
  await pass(minutes(32));
  explorer.startTurn();
  await pass(minutes(64));
  const [explore, read, look, count] = [time(94, 126), time(28, 28), time(28, 28), time(4, 4)];
  expect(times()).toEqual([time(95, 127), time(95, 127), explore, read, look, count]);
});

test("the elapsed time of a child agent runs on while one below it works, and not while it waits for a command", async ({
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(5));
  const reader = await explorer.createChild({ title: "Read", ...child });
  const looker = await reader.createChild({ title: "Look", ...child });
  reader.endTurn();
  explorer.endTurn();
  await pass(minutes(30));
  expect(times().slice(2)).toEqual([time(35, 35), time(30, 30), time(30, 30)]);
  looker.endTurn();
  await pass(minutes(10));
  expect(times().slice(2)).toEqual([time(35, 35), time(30, 30), time(30, 30)]);

  explorer.startTurn();
  explorer.runCommand();
  await pass(minutes(1));
  explorer.endTurn();
  await pass(minutes(20));
  expect(times().slice(2)).toEqual([time(36, 46), time(30, 30), time(30, 30)]);
});

test("a child agent that Paseo doesn't have keeps no time running on the line of the one that asked for it", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(5));
  paseo.cannotStart = "The program of this provider is missing";
  await expect(explorer.createChild({ title: "Read", ...child })).rejects.toThrow("missing");
  explorer.endTurn();
  await pass(minutes(30));
  expect(times()).toEqual([time(35, 35), time(35, 35), time(5, 5)]);
});

test("a child agent has not ended before its first turn, and a chat after its stage doesn't stretch it", async ({
  paseo,
  refine,
  shown,
  times,
  pass,
}) => {
  await pass(0);
  let beginNow = () => {};
  paseo.promptTakes = new Promise((resolve) => (beginNow = resolve));
  const created = refine.createChild({ title: "Explore", ...child });
  await expect.poll(() => shown("Refine")?.agents[0]?.children).toHaveLength(1);
  await pass(minutes(3));
  expect(times()[2]).toEqual(time(0, 3));
  beginNow();
  const explorer = await created;
  await pass(minutes(2));
  explorer.endTurn();
  await pass(minutes(5));
  expect(times()[2]).toEqual(time(2, 5));

  // It ends anew with a turn that comes before the end of its stage, also one that ends after that.
  explorer.startTurn();
  await refine.callTool("deliverer_report", briefing);
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  await pass(minutes(1));
  explorer.endTurn();
  await pass(minutes(100));
  expect(times()[2]).toEqual(time(3, 11));

  explorer.startTurn(human);
  await pass(minutes(4));
  expect(times()[2]).toEqual(time(7, 11));
  explorer.endTurn();
  await pass(minutes(4));
  expect(times()[2]).toEqual(time(7, 11));
});

test("a chat after the finish counts in the working time alone", async ({ paseo, refine, times, pass }) => {
  await pass(minutes(3));
  await refine.callTool("deliverer_report", briefing);
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  await pass(minutes(60));
  await refine.hear("Why a newsletter?");
  await pass(minutes(5));
  refine.endTurn();
  await pass(minutes(5));
  expect(times()).toEqual([time(8, 3), time(8, 3)]);
  expect(times("Spec")).toEqual([time(70, 70), time(70, 70)]);
});

test("the elapsed time runs on in a run that has failed or was stopped", async ({
  paseo,
  workspaceId,
  refine,
  shown,
  times,
  pass,
}) => {
  await pass(minutes(3));
  refine.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  await pass(minutes(4));
  expect(shown("Refine")?.state).toBe("failed");
  expect(times()).toEqual([time(3, 7), time(3, 7)]);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await pass(minutes(5));
  expect(shown("Refine")?.state).toBe("stopped");
  expect(times()).toEqual([time(3, 12), time(3, 12)]);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
});

test("a stage that has reported ends with that turn, also in a stopped run that waits to be continued", async ({
  paseo,
  workspaceId,
  refine,
  shown,
  times,
  timesAbove,
  pass,
}) => {
  await pass(minutes(3));
  await refine.callTool("deliverer_report", briefing);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => shown("Refine")?.state).toBe("finished");
  await pass(minutes(60));
  expect(times()).toEqual([time(3, 3), time(3, 3)]);
  // The phase and the run go by the same end.
  expect(timesAbove()).toEqual([time(3, 3), time(3, 3), undefined, undefined]);

  await refine.hear("Why a newsletter?");
  await pass(minutes(2));
  refine.endTurn();
  expect(times()).toEqual([time(5, 3), time(5, 3)]);

  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await paseo.waitForAgent("Spec");
  await pass(minutes(4));
  expect(times()).toEqual([time(5, 3), time(5, 3)]);
  expect(timesAbove()).toEqual([time(9, 69), time(9, 69), undefined, undefined]);
});

test("a replaced agent ends when it is replaced, and counts in its stage", async ({ paseo, refine, times, pass }) => {
  await pass(minutes(3));
  await paseo.plugin.call(retryRpc, { agentId: refine.id, withAnswers: false, corrections: [] });
  await expect.poll(() => paseo.agents.length).toBe(2);
  await pass(minutes(4));
  expect(times()).toEqual([time(7, 7), time(3, 3), time(4, 4)]);
  await refine.hear("What did you find?");
  await pass(minutes(1));
  expect(times()).toEqual([time(8, 8), time(4, 3), time(5, 5)]);
});

async function failBeforeItBegins(paseo: Paseo, workspaceId: string): Promise<void> {
  paseo.promptTakes = new Promise(() => {});
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const first = await paseo.waitForAgent("Refine");
  first.loseItsPrompt({ kind: "failed", error: { message: "Please log in" } });
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.stages[0]?.state).toBe("failed");
  first.close();
}

// The human logs in again before they press Continue.
test("an agent that is started anew because it never began goes on with the elapsed time of the first try", async ({
  paseo,
  workspaceId,
  times,
  timesAbove,
  pass,
}) => {
  await pass(0);
  await failBeforeItBegins(paseo, workspaceId);
  await pass(minutes(120));
  paseo.promptTakes = undefined;
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => paseo.agents.length).toBe(2);
  await pass(minutes(5));
  expect(times()).toEqual([time(5, 125), time(5, 125)]);
  expect(timesAbove()).toEqual([time(5, 125), time(5, 125), undefined, undefined]);
});

test("an agent from before the update that is started anew counts from then on", async ({
  paseo,
  workspaceId,
  times,
  pass,
}) => {
  await pass(0);
  await failBeforeItBegins(paseo, workspaceId);
  await paseo.reloadPlugin(() => forgetStats(paseo, workspaceId));
  await pass(minutes(120));
  paseo.promptTakes = undefined;
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => paseo.agents.length).toBe(2);
  await pass(minutes(5));
  expect(times()).toEqual([time(5, 5), time(5, 5)]);
});

test("a stage ends with the last end of its agents, and an agent with the result that the human sets", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  const [law, form, rhythm, wording] = ["Law", "Form", "Rhythm", "Wording"].map((title, index) => ({
    reference: `https://github.com/slamdev/newsletter/issues/${index + 11}`,
    title,
    // Of those that need the human, one at a time.
    type: index < 2 ? "research" : "grilling",
  }));
  const map = "https://github.com/slamdev/newsletter/issues/10";
  const set = (field: "ticket" | "complete", value = "") =>
    paseo.plugin.call(setResultRpc, { workspaceId, stage: "workTheMap", field, value });
  paseo.settings = { rows: { default: fake }, parallelConversations: 1 };
  await refine.callTool("deliverer_report", { map, workable: [law, form, rhythm, wording] });
  refine.endTurn();
  const [lawAgent] = await Promise.all(["Law", "Form", "Rhythm"].map((title) => paseo.waitForAgent(title)));
  await pass(minutes(2));
  expect(await set("ticket", form?.reference)).toEqual({ refused: null });
  // Nobody has begun this one.
  expect(await set("ticket", wording?.reference)).toEqual({ refused: null });
  await pass(minutes(3));
  await lawAgent?.callTool("deliverer_report", { outcome: "closed", workable: [] });
  lawAgent?.endTurn();
  await pass(minutes(4));
  const ended = [time(5, 5), time(2, 2)];
  expect(times("Work the map")).toEqual([time(9, 9), ...ended, time(9, 9), undefined]);
  expect(await set("complete")).toEqual({ refused: null });
  await paseo.waitForAgent("Spec");
  await pass(minutes(8));
  // The last one stands for the agent that would have found the map complete.
  expect(times("Work the map")).toEqual([time(9, 9), ...ended, time(9, 9), undefined, undefined]);
});

test("a run from before the update goes on, and only what starts from then on gets times", async ({
  paseo,
  workspaceId,
  refine,
  times,
  timesAbove,
  pass,
}) => {
  const old = await refine.createChild({ title: "Explore", ...child });
  await pass(0);
  await paseo.reloadPlugin(() => forgetStats(paseo, workspaceId));
  await pass(minutes(3));
  refine.endTurn();
  old.endTurn();
  refine.startTurn();
  old.startTurn();
  await pass(minutes(3));
  expect(times()).toEqual([undefined, undefined, undefined]);
  expect(timesAbove()).toEqual([undefined, undefined, undefined, undefined]);

  const reader = await refine.createChild({ title: "Read", ...child });
  await pass(minutes(2));
  expect(times()).toEqual([time(2, 2), undefined, undefined, time(2, 2)]);
  reader.endTurn();
  await refine.callTool("deliverer_report", briefing);
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  await pass(minutes(4));
  expect(times()).toEqual([time(2, 2), undefined, undefined, time(2, 2)]);
  expect(times("Spec")).toEqual([time(4, 4), time(4, 4)]);
  expect(timesAbove()).toEqual([time(6, 6), time(6, 6), undefined, undefined]);
  expect(storedRun(paseo, workspaceId)).toMatchObject({ format: 1 });
});

// Paseo refuses to create the one, and archived the other before the plugin saw it.
test("a child agent that Paseo doesn't have keeps no time running in a run from before the update", async ({
  paseo,
  workspaceId,
  refine,
  times,
  timesAbove,
  pass,
}) => {
  await pass(0);
  await paseo.reloadPlugin(async () => {
    forgetStats(paseo, workspaceId);
    (await refine.createChild({ title: "Explore", ...child })).archive();
  });
  paseo.cannotStart = "The program of this provider is missing";
  await expect(refine.createChild({ title: "Look", ...child })).rejects.toThrow("missing");
  paseo.cannotStart = undefined;
  await pass(minutes(3));
  expect(times()).toEqual([undefined, undefined]);
  expect(timesAbove()).toEqual([undefined, undefined, undefined, undefined]);

  const reader = await refine.createChild({ title: "Read", ...child });
  await pass(minutes(2));
  reader.endTurn();
  await pass(minutes(60));
  expect(times()).toEqual([time(2, 2), undefined, time(2, 2)]);
  expect(timesAbove()).toEqual([time(2, 2), time(2, 2), undefined, undefined]);
});

test("a turn that goes on during a reload loses only the time without the plugin", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(3));
  await paseo.reloadPlugin(() => pass(minutes(10)));
  await pass(minutes(4));
  expect(times()).toEqual([time(7, 17), time(7, 17), time(7, 17)]);
  refine.endTurn();
  explorer.endTurn();
  await pass(minutes(5));
  expect(times()).toEqual([time(7, 22), time(7, 22), time(7, 17)]);
});

test("a turn that a crash cut off doesn't count, and the turns before it do", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(3));
  refine.endTurn();
  explorer.endTurn();
  await pass(minutes(2));
  refine.startTurn();
  explorer.startTurn();
  await pass(minutes(4));
  // A crash leaves the file as it was then.
  const file = fileOf(paseo, workspaceId);
  const atCrash = readFileSync(file);
  await paseo.restart(async () => {
    writeFileSync(file, atCrash);
    await pass(minutes(20));
  });
  expect(times()).toEqual([time(3, 29), time(3, 29), time(3, 29)]);
  await expect.poll(() => explorer.messages).toHaveLength(1);
  refine.startTurn();
  explorer.startTurn();
  await pass(minutes(5));
  expect(times()).toEqual([time(8, 34), time(8, 34), time(8, 34)]);
});

test("a child agent that a crash cut off for good ends no sooner than its last turn began", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(3));
  explorer.endTurn();
  await pass(minutes(2));
  explorer.startTurn();
  await pass(minutes(10));
  const file = fileOf(paseo, workspaceId);
  const atCrash = readFileSync(file);
  await paseo.restart(async () => {
    writeFileSync(file, atCrash);
    await pass(minutes(20));
    explorer.archive();
  });
  await pass(minutes(1));
  expect(times()[2]).toEqual(time(3, 5));
});

// That version keeps the start and the turns, and knows no end.
test("agents that ended under an older version of the plugin don't go on after the next update", async ({
  paseo,
  workspaceId,
  refine,
  times,
  timesAbove,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(2));
  explorer.endTurn();
  await pass(minutes(1));
  await finish(refine, briefing);
  const spec = await paseo.waitForAgent("Spec");
  const reader = await spec.createChild({ title: "Read", ...child });
  await pass(minutes(4));
  reader.endTurn();
  await pass(0);
  await paseo.reloadPlugin(async () => {
    forget(paseo, workspaceId, "endedAt");
    await pass(minutes(60));
  });
  await pass(minutes(5));
  expect(times()).toEqual([time(3, 3), time(3, 3), time(2, 2)]);
  expect(times("Spec")).toEqual([time(9, 69), time(9, 69), time(4, 4)]);
  expect(timesAbove()).toEqual([time(12, 72), time(12, 72), undefined, undefined]);

  await refine.hear("Why a newsletter?");
  await pass(minutes(1));
  refine.endTurn();
  expect(times()[1]).toEqual(time(4, 3));
});

// Paseo's own restart begins with a close too, so the plugin waits before it takes the turn for ended.
test("the turn of an agent that is closed ends when the plugin hears of it", async ({ refine, times, pass }) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  const reader = await refine.createChild({ title: "Read", ...child });
  // Fifteen seconds before the next minute, which the wait of the plugin goes past.
  await pass(minutes(3) - 15);
  refine.endTurn();
  explorer.close();
  reader.close({ by: refine });
  await pass(35);
  await pass(minutes(6));
  expect(times()).toEqual([time(2, 9), time(2, 9), time(2, 2), time(2, 2)]);
});

test("a restart ends the turns it cuts off, and the elapsed time runs on through the outage", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  const reader = await refine.createChild({ title: "Read", ...child });
  await pass(minutes(2));
  reader.endTurn();
  await pass(minutes(1));
  await paseo.restart(() => pass(minutes(20)));
  expect(times()).toEqual([time(3, 23), time(3, 23), time(3, 23), time(2, 2)]);
  await expect.poll(() => explorer.messages).toHaveLength(1);
  await pass(minutes(1));
  // Nobody has begun to carry on yet.
  expect(times()).toEqual([time(3, 24), time(3, 24), time(3, 24), time(2, 2)]);
  refine.startTurn();
  explorer.startTurn();
  await pass(minutes(5));
  expect(times()).toEqual([time(8, 29), time(8, 29), time(8, 29), time(2, 2)]);
  expect(storedRun(paseo, workspaceId)).toMatchObject({ format: 1 });
});

// It has not begun to carry on, so only its own turn before the restart counts.
test.for([
  { how: "that Paseo refuses", fail: (paseo: Paseo) => void (paseo.cannotSend = "Blocked by a rule") },
  { how: "that Paseo holds back", fail: (paseo: Paseo) => void (paseo.cannotOpen = true) },
  {
    how: "that the human takes back",
    unheard: (explorer: Agent) => explorer.unqueue(explorer.queue.items[0]?.id ?? ""),
  },
  { how: "that is gone with its archived agent", unheard: (explorer: Agent) => explorer.archive() },
])(
  "a cut-off child agent ends with its last turn once a message $how has failed, and goes on with its next turn",
  async ({ fail, unheard }, { paseo, refine, times, pass }) => {
    await pass(0);
    const explorer = await refine.createChild({ title: "Explore", ...child });
    await pass(minutes(3));
    let sendNow = () => {};
    paseo.sendTakes = new Promise((resolve) => (sendNow = resolve));
    await paseo.restart(() => pass(minutes(20)));
    await expect.poll(() => paseo.heldSends).toBe(2);
    await pass(minutes(1));
    expect(times()[2]).toEqual(time(3, 24));

    fail?.(paseo);
    sendNow();
    if (unheard) {
      await expect.poll(() => explorer.queue.items).toHaveLength(1);
      await pass(0);
      expect(times()[2]).toEqual(time(3, 24));
      await paseo.reloadPlugin(() => unheard(explorer));
    }
    // The plugin looks for a message that has left the queue once more after two seconds.
    await pass(5);
    expect(times()[2]).toEqual(time(3, 3));
    await pass(minutes(6));
    // A stage agent ends only when it has finished or was dismissed.
    expect(times()).toEqual([time(3, 30), time(3, 30), time(3, 3)]);

    explorer.unarchive();
    explorer.startTurn();
    await pass(minutes(2));
    expect(times()[2]).toEqual(time(5, 32));
  },
);

test("the elapsed time of a cut-off child agent runs on while another message to it is on its way", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  paseo.promptTakes = new Promise(() => {});
  void explorer.createChild({ title: "Read", ...child }).catch(() => {});
  await expect.poll(() => paseo.agents.length).toBe(3);
  await pass(minutes(3));
  // The second message tells it that its own child agent never began.
  await paseo.restart(() => pass(minutes(20)));
  await expect.poll(() => explorer.queue.items).toHaveLength(2);
  const [first, second] = explorer.queue.items;
  await pass(0);
  await paseo.reloadPlugin(() => explorer.unqueue(first?.id ?? ""));
  await pass(minutes(1));
  expect(times()[2]).toEqual(time(3, 24));
  await paseo.reloadPlugin(() => explorer.unqueue(second?.id ?? ""));
  await pass(5);
  // Its own child agent ended after the restart, when the plugin gave it up.
  expect(times().slice(2)).toEqual([time(3, 23), time(0, 23)]);
});

// Paseo has the first message and can't open the agent for it, while the second one is still under way.
test("a cut-off child agent whose first message is held back ends once the second one is refused", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  paseo.promptTakes = new Promise(() => {});
  void explorer.createChild({ title: "Read", ...child }).catch(() => {});
  await expect.poll(() => paseo.agents.length).toBe(3);
  await pass(minutes(3));
  let refuseNow = () => {};
  const admit = paseo.admitMessage.bind(paseo);
  vi.spyOn(paseo, "admitMessage").mockImplementation(async (message, account) => {
    if (message.agent.id === explorer.id && explorer.messages.length === 1) {
      paseo.sendTakes = new Promise((resolve) => (refuseNow = resolve));
    }
    await admit(message, account);
  });
  await paseo.restart(() => pass(minutes(20)));
  await expect.poll(() => paseo.heldSends).toBe(1);
  explorer.holdQueue();
  await pass(minutes(1));
  expect(times()[2]).toEqual(time(3, 24));
  paseo.cannotSend = "Blocked by a rule";
  refuseNow();
  await pass(5);
  // Its own child agent ended after the restart, when the plugin gave it up.
  expect(times().slice(2)).toEqual([time(3, 23), time(0, 23)]);
});

test("a cut-off child agent ends when its stage agent is replaced while a message to it is on its way", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(3));
  let sendNow = () => {};
  paseo.sendTakes = new Promise((resolve) => (sendNow = resolve));
  await paseo.restart(() => pass(minutes(20)));
  await expect.poll(() => paseo.heldSends).toBe(2);
  await paseo.plugin.call(retryRpc, { agentId: refine.id, withAnswers: false, corrections: [] });
  paseo.cannotSend = "Blocked by a rule";
  sendNow();
  await pass(minutes(6));
  expect(times()[2]).toEqual(time(3, 3));
});

test("a message that breaks off because Paseo shuts down doesn't end a cut-off child agent", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(3));
  await paseo.restart(() => (paseo.cannotSend = "Agent manager is shutting down"));
  await pass(minutes(4));
  expect(times()[2]).toEqual(time(3, 7));
  await paseo.restart(() => (paseo.cannotSend = undefined));
  await expect.poll(() => explorer.messages).toHaveLength(1);
  await pass(minutes(1));
  expect(times()[2]).toEqual(time(3, 8));
});

// Nothing sends the message again then, because the run needs no more of the stage.
test.for([
  { when: "has finished", isOver: true },
  { when: "was cut off after its report", isOver: false },
])(
  "a cut-off child agent ends once Continue goes on without it, under a stage agent that $when",
  async ({ isOver }, { paseo, workspaceId, refine, times, pass }) => {
    await pass(0);
    const explorer = await refine.createChild({ title: "Explore", ...child });
    await refine.callTool("deliverer_report", briefing);
    if (isOver) {
      refine.endTurn();
      await paseo.waitForAgent("Spec");
    }
    await pass(minutes(3));
    await paseo.restart(() => (paseo.cannotSend = "Agent manager is shutting down"));
    await pass(minutes(1));
    await paseo.plugin.call(stopRunRpc, { workspaceId });
    await paseo.restart(() => (paseo.cannotSend = undefined));
    await pass(minutes(1));
    expect(times()[2]).toEqual(time(3, 5));

    await paseo.plugin.call(continueRunRpc, { workspaceId });
    await paseo.waitForAgent("Spec");
    await pass(minutes(6));
    expect(explorer.messages).toEqual([]);
    expect(times()[2]).toEqual(time(3, 3));
  },
);

// Its stage agent goes on for the human's question, but nobody writes to an archived child agent.
test("a cut-off child agent that was archived ends when Continue lets its reported stage agent answer", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await finish(refine, briefing);
  await paseo.waitForAgent("Spec");
  await refine.hear("Why a newsletter?");
  await pass(minutes(3));
  await paseo.restart(() => (paseo.cannotSend = "Agent manager is shutting down"));
  await pass(minutes(1));
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.restart(() => (paseo.cannotSend = undefined));
  explorer.archive();
  await pass(minutes(1));
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => refine.messages).toHaveLength(1);
  await pass(minutes(6));
  expect(times()[2]).toEqual(time(3, 3));
});

// Whoever archived it is done with it, so Continue writes only to the other one.
test("a cut-off child agent that was archived ends with Continue, and one that is written to again runs on", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  const reader = await refine.createChild({ title: "Read", ...child });
  await pass(minutes(3));
  await paseo.restart(() => (paseo.cannotSend = "Agent manager is shutting down"));
  await pass(minutes(1));
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.restart(() => (paseo.cannotSend = undefined));
  explorer.archive();
  await pass(minutes(1));
  let sendNow = () => {};
  paseo.sendTakes = new Promise((resolve) => (sendNow = resolve));
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => paseo.heldSends).toBeGreaterThan(0);
  expect(times().slice(2)).toEqual([time(3, 3), time(3, 5)]);
  sendNow();
  await expect.poll(() => reader.messages.length).toBeGreaterThan(0);
  await pass(minutes(6));
  expect(explorer.messages).toEqual([]);
  expect(times().slice(2)).toEqual([time(3, 3), time(3, 11)]);
});

test("a cut-off child agent goes on when the message to it arrives only after Continue", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await finish(refine, briefing);
  await paseo.waitForAgent("Spec");
  await pass(minutes(3));
  let sendNow = () => {};
  paseo.sendTakes = new Promise((resolve) => (sendNow = resolve));
  await paseo.restart(() => pass(minutes(20)));
  await expect.poll(() => paseo.heldSends).toBe(2);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await pass(minutes(1));
  expect(times()[2]).toEqual(time(3, 24));
  sendNow();
  await expect.poll(() => explorer.messages).toHaveLength(1);
  explorer.startTurn();
  await pass(minutes(5));
  explorer.endTurn();
  await pass(minutes(6));
  expect(times()[2]).toEqual(time(8, 29));
});

// Paseo does so without the plugin's message, and possibly before it calls the plugin's hooks.
test("a turn in which Paseo itself continues an agent counts, also before the first hook", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  paseo.config.resumeOnStartup = true;
  await pass(0);
  await pass(minutes(3));
  refine.close();
  await paseo.reloadPlugin(
    () => pass(minutes(10)),
    () => refine.resume(),
  );
  await new Promise((resolve) => setTimeout(resolve, 700));
  await pass(minutes(4));
  expect(refine.messages).toEqual([]);
  expect(times()).toEqual([time(7, 17), time(7, 17)]);
});

test("a chat that goes on during a reload counts on in a stopped run", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(minutes(1));
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  await refine.hear("What did you find?");
  await pass(minutes(3));
  await paseo.reloadPlugin(() => pass(minutes(10)));
  await pass(minutes(4));
  expect(refine.isInTurn).toBe(true);
  expect(times()).toEqual([time(8, 18), time(8, 18)]);
});

// Nobody but Paseo's news tells of that end. After a close, it names no turn that has ended.
test.for([
  { how: "ends", end: (agent: Agent) => agent.endTurn() },
  { how: "is cut off by a close", end: (agent: Agent) => agent.close() },
])(
  "a turn in a stopped run that $how before the first hook after a reload stops counting",
  async ({ end }, { paseo, workspaceId, refine, times, pass }) => {
    await pass(0);
    const explorer = await refine.createChild({ title: "Explore", ...child });
    await pass(minutes(1));
    await paseo.plugin.call(stopRunRpc, { workspaceId });
    await expect.poll(() => [refine, explorer].some(({ isInTurn }) => isInTurn)).toBe(false);
    await pass(minutes(3));
    // The plugin would end them itself.
    paseo.cannotStop = "This agent hangs";
    await paseo.reloadPlugin(
      () => [refine, explorer].forEach((agent) => agent.startTurn()),
      () => [refine, explorer].forEach(end),
    );
    await pass(minutes(6));
    expect(times()).toEqual([time(1, 10), time(1, 10), time(1, 4)]);
  },
);

// Its hook is the first that tells of the turn.
test("a turn that the plugin only counts ends with the close of its agent", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(1));
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => explorer.isInTurn).toBe(false);
  paseo.cannotStop = "This agent hangs";
  await paseo.reloadPlugin(() => explorer.startTurn());
  // The plugin catches up in several steps.
  await pass(5);
  await pass(minutes(2));
  paseo.tellsLate = true;
  explorer.close({ by: refine });
  await pass(minutes(6));
  expect(times()[2]).toEqual(time(3, 3));
});

test("a child agent whose only turn went by without the plugin in a stopped run has ended", async ({
  paseo,
  workspaceId,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await expect.poll(() => refine.isInTurn).toBe(false);
  let explorer: Agent | undefined;
  await paseo.reloadPlugin(async () => {
    explorer = await refine.createChild({ title: "Explore", ...child });
    await pass(minutes(3));
    explorer.endTurn();
  });
  await pass(minutes(6));
  expect(times()[2]).toEqual(time(0, 0));

  await explorer?.hear("What did you find?");
  await pass(minutes(2));
  expect(times()[2]).toEqual(time(2, 8));
});

test("a child agent whose only turn went by without the plugin under a replaced agent has ended", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  await paseo.plugin.call(retryRpc, { agentId: refine.id, withAnswers: false, corrections: [] });
  await expect.poll(() => paseo.agents.length).toBe(2);
  await expect.poll(() => refine.isInTurn).toBe(false);
  await paseo.reloadPlugin(async () => (await refine.createChild({ title: "Explore", ...child })).endTurn());
  await pass(minutes(6));
  expect(times()[2]).toEqual(time(0, 0));
});

// Its archive with the workspace cuts its start off, which no hook tells.
test("a child agent that never began has ended once Continue archives it", async ({
  paseo,
  workspaceId,
  refine,
  shown,
  times,
  pass,
}) => {
  await pass(0);
  paseo.promptTakes = new Promise(() => {});
  void refine.createChild({ title: "Explore", ...child }).catch(() => {});
  await expect.poll(() => shown("Refine")?.agents[0]?.children).toHaveLength(1);
  const explorer = await paseo.waitForAgent("Explore");
  await pass(minutes(2));
  const workspace = paseo.workspace(workspaceId);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await pass(minutes(1));
  paseo.restoreWorkspace(workspace);
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => explorer.snapshot.archivedAt).toBeTruthy();
  await pass(minutes(6));
  expect(times()[2]).toEqual(time(0, 3));
});

test("a child agent that was archived without the plugin ends although a message to it was on its way", async ({
  paseo,
  refine,
  times,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(3));
  paseo.sendTakes = new Promise(() => {});
  await paseo.restart(() => pass(minutes(20)));
  await expect.poll(() => paseo.heldSends).toBe(2);
  await pass(minutes(1));
  await paseo.reloadPlugin(() => explorer.archive());
  await pass(minutes(6));
  expect(times()[2]).toEqual(time(3, 3));

  explorer.unarchive();
  explorer.startTurn();
  await pass(minutes(2));
  expect(times()[2]).toEqual(time(5, 32));
});

async function finish(agent: Agent, report: object): Promise<void> {
  expect(await agent.callTool("deliverer_report", report)).not.toHaveProperty("isError");
  agent.endTurn();
}

const code = { branch: "newsletter" };

async function reachImplement(paseo: Paseo, refine: Agent): Promise<Agent> {
  const spec = { spec: "https://github.com/slamdev/newsletter/issues/8" };
  const tickets = [{ reference: "https://github.com/slamdev/newsletter/issues/9", title: "Visitors sign up" }];
  await finish(refine, briefing);
  await finish(await paseo.waitForAgent("Spec"), { ...spec, title: "Visitors get the newsletter" });
  await finish(await paseo.waitForAgent("Trim"), spec);
  await finish(await paseo.waitForAgent("Tickets"), { tickets });
  return paseo.waitForAgent("Implement");
}

test("a phase counts its stages and the run everything, each with parallel turns once", async ({
  paseo,
  refine,
  timesAbove,
  pass,
}) => {
  await pass(minutes(3));
  const explorer = await refine.createChild({ title: "Explore", ...child });
  await pass(minutes(2));
  expect(timesAbove()).toEqual([time(5, 5), time(5, 5), undefined, undefined]);
  refine.endTurn();
  await pass(minutes(1));
  explorer.endTurn();
  await pass(minutes(10));
  refine.startTurn();
  const implement = await reachImplement(paseo, refine);
  await pass(minutes(4));
  // Plan has ended with its last stage.
  expect(timesAbove()).toEqual([time(10, 20), time(6, 16), time(4, 4), undefined]);

  // At the same time as Implement.
  await refine.hear("Why a newsletter?");
  await pass(minutes(2));
  refine.endTurn();
  expect(timesAbove()).toEqual([time(12, 22), time(8, 16), time(6, 6), undefined]);

  await finish(implement, code);
  await finish(await paseo.waitForAgent("Settle"), code);
  const pr = await paseo.waitForAgent("PR");
  await pass(minutes(5));
  await finish(pr, code);
  await pass(minutes(60));
  expect(timesAbove()).toEqual([time(17, 27), time(8, 16), time(11, 11), undefined]);
});

test("a watching Run tab gets the run again each minute, also while it is stopped or waits for the human", async ({
  paseo,
  workspaceId,
  refine,
  pass,
}) => {
  await pass(0);
  const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
  const shows = () => events.at(-1)?.run?.stats?.times;
  await pass(1);
  const before = events.length;
  await pass(60);
  expect(shows()).toEqual(time(1, 1));
  await pass(60);
  expect(shows()).toEqual(time(2, 2));
  expect(events).toHaveLength(before + 2);

  refine.endTurn();
  await pass(minutes(3));
  expect(shows()).toEqual(time(2, 5));
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await pass(minutes(3));
  expect(shows()).toEqual(time(2, 8));

  close();
  const last = events.length;
  await pass(minutes(5));
  expect(events).toHaveLength(last);
});

test("a finished run is sent each minute only while one of its agents is in a turn", async ({
  paseo,
  workspaceId,
  refine,
  pass,
}) => {
  await pass(0);
  const implement = await reachImplement(paseo, refine);
  const helper = await implement.createChild({ title: "Sign up", ...child });
  helper.endTurn();
  await finish(implement, code);
  await finish(await paseo.waitForAgent("Settle"), code);
  await finish(await paseo.waitForAgent("PR"), code);
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await expect.poll(() => events.at(-1)?.run?.summary).toBeTruthy();
  await pass(5);
  const atRest = async () => {
    const before = events.length;
    await pass(minutes(5));
    expect(events).toHaveLength(before);
  };
  await atRest();
  for (const agent of [refine, helper]) {
    await agent.hear("Why a newsletter?");
    await pass(5);
    const before = events.length;
    await pass(minutes(3));
    expect(events).toHaveLength(before + 3);
    agent.endTurn();
    await pass(5);
    await atRest();
  }
});

// The plugin's own stop of a replaced agent fails here, or it would end the turn.
test("a finished run is sent each minute also while a replaced agent is in a turn that began during a reload", async ({
  paseo,
  workspaceId,
  refine,
  pass,
}) => {
  await pass(0);
  await paseo.plugin.call(retryRpc, { agentId: refine.id, withAnswers: false, corrections: [] });
  await expect.poll(() => paseo.agents.length).toBe(2);
  await expect.poll(() => refine.isInTurn).toBe(false);
  const implement = await reachImplement(paseo, await paseo.waitForAgent("Refine"));
  await finish(implement, code);
  await finish(await paseo.waitForAgent("Settle"), code);
  await finish(await paseo.waitForAgent("PR"), code);
  await pass(5);
  paseo.cannotStop = "This agent hangs";
  await paseo.reloadPlugin(() => refine.startTurn(human));
  await pass(5);
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const working = () => events.at(-1)?.run?.stages[0]?.agents[0]?.stats?.times?.working;
  await pass(minutes(3));
  expect(events.at(-1)?.run?.summary).toBeTruthy();
  expect(working()).toBe(3);
  refine.endTurn();
  await pass(5);
  const before = events.length;
  await pass(minutes(5));
  expect(events).toHaveLength(before);
});

const all = (dollars: number): Cost => ({ dollars, isComplete: true });
const atLeast = (dollars: number): Cost => ({ dollars, isComplete: false });
const unknown: Cost = { isComplete: false };

// A lower figure is that of a new count, as after `/clear`.
test("an agent costs the highest figure told, and lacks a part for good once a lower one came", async ({
  paseo,
  workspaceId,
  refine,
}) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const shows = () => events.at(-1)?.run?.stages[0]?.agents[0]?.stats?.cost;
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
  refine.tellCost(2.5);
  refine.endTurn();
  await expect.poll(shows).toEqual(all(2.5));
  refine.startTurn();
  for (const none of [undefined, 0, 2.5]) {
    refine.tellCost(none);
    await settled();
    expect(shows()).toEqual(all(2.5));
  }
  refine.tellCost(1.25);
  await expect.poll(shows).toEqual(atLeast(2.5));
  refine.tellCost(4);
  await expect.poll(shows).toEqual(atLeast(4));
});

// The turn that begins at once can tell a usage without the figure before the plugin is done with the news of the last one.
test("a cost counts also where a usage without one follows it at once", async ({ refine, costs }) => {
  refine.tellCost(3);
  refine.endTurn();
  refine.startTurn();
  refine.tellCost();
  await expect.poll(() => costs()).toEqual([all(3), all(3)]);
});

test("a cost counts at once where the answer that has it comes after newer news", async ({ paseo, refine, costs }) => {
  refine.endTurn();
  await expect.poll(() => costs()).toEqual([unknown, unknown]);
  await paseo.reloadPlugin();
  let answerNow = () => {};
  paseo.lookUpTakes = new Promise((resolve) => (answerNow = resolve));
  // Only an answer of Paseo has the figure.
  paseo.tellsLate = true;
  refine.tellCost(3);
  // The plugin's second look after a start comes after half a second.
  await new Promise((resolve) => setTimeout(resolve, 700));
  paseo.tellsLate = false;
  refine.tellCost();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(costs()).toEqual([unknown, unknown]);
  answerNow();
  await expect.poll(() => costs()).toEqual([all(3), all(3)]);
});

test("a cost told in an agent's first turn is stored, and shows and counts only once that turn has ended", async ({
  paseo,
  refine,
  costs,
  costsAbove,
}) => {
  const explorer = await refine.createChild({ title: "Explore", ...child });
  explorer.tellCost(0.5);
  // After a reload, only what was stored can bring the figure back.
  explorer.tellCost();
  await paseo.reloadPlugin();
  expect(costs()).toEqual([undefined, undefined, undefined]);
  expect(costsAbove()).toEqual([undefined, undefined, undefined, undefined]);
  refine.tellCost(3);
  refine.endTurn();
  // Without a mark.
  await expect.poll(() => costs()).toEqual([all(3), all(3), undefined]);
  expect(costsAbove()).toEqual([all(3), all(3), undefined, undefined]);
  explorer.endTurn();
  await expect.poll(() => costs()).toEqual([all(3.5), all(3.5), all(0.5)]);
});

// The plugin continues the agent with a message, or Paseo does it itself.
test.for([false, true])(
  "a restart ends the first turn that it cuts off, resumed by Paseo: %s",
  async (resumes, { paseo, refine, costs }) => {
    paseo.config.resumeOnStartup = resumes;
    const explorer = await refine.createChild({ title: "Explore", ...child });
    refine.tellCost(3);
    await expect.poll(() => costs()).toEqual([undefined, undefined, undefined]);
    await paseo.restart();
    if (!resumes) {
      await expect.poll(() => [refine, explorer].map(({ messages }) => messages.length)).toEqual([1, 1]);
      refine.startTurn();
      explorer.startTurn();
    }
    await expect.poll(() => costs()).toEqual([atLeast(3), atLeast(3), unknown]);
  },
);

test("an agent lacks its cost once a turn has ended without one, also a failed one", async ({
  paseo,
  workspaceId,
  refine,
  costs,
}) => {
  refine.tellCost();
  await expect.poll(() => costs()).toEqual([undefined, undefined]);
  refine.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  await expect.poll(() => costs()).toEqual([unknown, unknown]);
  // Its next turn doesn't change that.
  await paseo.plugin.call(continueRunRpc, { workspaceId });
  await expect.poll(() => refine.messages).toHaveLength(1);
  refine.startTurn();
  await new Promise(setImmediate);
  expect(costs()).toEqual([unknown, unknown]);
  // Claude's provider tells it just before the failure.
  refine.tellCost(1.5);
  refine.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  await expect.poll(() => costs()).toEqual([all(1.5), all(1.5)]);
});

test.for([
  { outcome: { kind: "failed", error: { message: "Please log in" } }, isLate: false },
  { outcome: { kind: "canceled", reason: "Interrupted" }, isLate: false },
  { outcome: { kind: "failed", error: { message: "Please log in" } }, isLate: true },
] as const)(
  "an agent whose first turn ended as $outcome.kind before it began lacks nothing until one has ended, hook late: $isLate",
  async ({ outcome, isLate }, { paseo, refine, shown, costs, costsAbove, pass }) => {
    refine.tellCost(3);
    refine.endTurn();
    await expect.poll(() => costs()).toEqual([all(3), all(3)]);
    // Only once the plugin has caught up after its start does it note news that comes before the hook.
    if (isLate) await new Promise((resolve) => setTimeout(resolve, 700));
    paseo.promptTakes = new Promise(() => {});
    void refine.createChild({ title: "Explore", ...child }).catch(() => {});
    const explorer = await paseo.waitForAgent("Explore");
    const hookTakes = new Promise<void>((resolve) => setTimeout(resolve, 50));
    explorer.loseItsPrompt(outcome, isLate ? { hookTakes } : {});
    await expect
      .poll(() => shown("Refine")?.agents[0]?.children[0]?.state)
      .toBe(outcome.kind === "failed" ? "failed" : "stopped");
    const lacksNothing = async () => {
      // Paseo's news of the agent can come after the hook.
      await pass(5);
      expect(costs()).toEqual([all(3), all(3), undefined]);
      expect(costsAbove()).toEqual([all(3), all(3), undefined, undefined]);
    };
    await lacksNothing();
    await paseo.reloadPlugin();
    await lacksNothing();

    explorer.startTurn();
    await lacksNothing();
    explorer.endTurn({ kind: "failed", error: { message: "Overloaded" } });
    await expect.poll(() => costs()).toEqual([atLeast(3), atLeast(3), unknown]);
    expect(costsAbove()).toEqual([atLeast(3), atLeast(3), undefined, undefined]);
  },
);

// The plugin continues nobody there, and knows of the turn only by its id.
test("a first turn that went by without the plugin in a stopped run makes the cost of an agent due", async ({
  paseo,
  workspaceId,
  shown,
  costs,
}) => {
  paseo.promptTakes = new Promise(() => {});
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  await new Promise((resolve) => setTimeout(resolve, 700));
  refine.loseItsPrompt({ kind: "failed", error: { message: "Please log in" } });
  await expect.poll(() => shown("Refine")?.state).toBe("failed");
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  expect(costs()).toEqual([undefined, undefined]);
  await paseo.reloadPlugin(() => {
    refine.startTurn(human);
    refine.endTurn();
  });
  await expect.poll(() => costs()).toEqual([unknown, unknown]);
});

// The crash came before the plugin had stored that the turn began, and only the chat shows it.
test("a first turn that a crash cut off as it began leaves the agent without its cost", async ({
  paseo,
  workspaceId,
  refine,
  shown,
  costs,
}) => {
  let beginNow = () => {};
  paseo.promptTakes = new Promise((resolve) => (beginNow = resolve));
  const created = refine.createChild({ title: "Explore", ...child });
  await expect.poll(() => shown("Refine")?.agents[0]?.children).toHaveLength(1);
  const file = fileOf(paseo, workspaceId);
  const atCrash = readFileSync(file);
  beginNow();
  const explorer = await created;
  await paseo.restart(() => writeFileSync(file, atCrash));
  await expect.poll(() => explorer.messages).toHaveLength(1);
  await expect.poll(() => costs()[2]).toEqual(unknown);
});

test("an agent that never began lacks nothing after Retry has replaced it", async ({ paseo, workspaceId, costs }) => {
  paseo.promptTakes = new Promise(() => {});
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const first = await paseo.waitForAgent("Refine");
  first.loseItsPrompt({ kind: "failed", error: { message: "Please log in" } });
  paseo.promptTakes = undefined;
  await paseo.plugin.call(retryRpc, { agentId: first.id, withAnswers: false, corrections: [] });
  await expect.poll(() => paseo.agents.length).toBe(2);
  const second = await paseo.waitForAgent("Refine");
  await expect.poll(() => second.isInTurn).toBe(true);
  expect(costs()).toEqual([undefined, undefined, undefined]);
  second.tellCost(2);
  second.endTurn();
  await expect.poll(() => costs()).toEqual([all(2), undefined, all(2)]);
});

test("an agent lacks nothing while its first turn goes on through a reload", async ({ paseo, refine, costs, pass }) => {
  await pass(0);
  await paseo.reloadPlugin();
  // The plugin catches up in several steps.
  await pass(5);
  expect(costs()).toEqual([undefined, undefined]);
  refine.endTurn();
  await expect.poll(() => costs()).toEqual([unknown, unknown]);
});

test("a line counts the cost of all agents below it, and says when one lacks its own", async ({
  paseo,
  refine,
  costs,
}) => {
  const explorer = await refine.createChild({ title: "Explore", ...child });
  const reader = await explorer.createChild({ title: "Read", ...child });
  const looker = await refine.createChild({ title: "Look", ...child });
  refine.tellCost(4);
  refine.endTurn();
  reader.tellCost(0.5);
  reader.endTurn();
  // Those in their first turn lack nothing so far.
  await expect.poll(() => costs()).toEqual([all(4.5), all(4.5), all(0.5), all(0.5), undefined]);
  explorer.endTurn();
  await expect.poll(() => costs()).toEqual([atLeast(4.5), atLeast(4.5), atLeast(0.5), all(0.5), undefined]);
  explorer.tellCost(0.25);
  looker.endTurn();
  await expect.poll(() => costs()).toEqual([atLeast(4.75), atLeast(4.75), all(0.75), all(0.5), unknown]);
  looker.tellCost(2);
  await expect.poll(() => costs()).toEqual([all(6.75), all(6.75), all(0.75), all(0.5), all(2)]);

  await paseo.plugin.call(retryRpc, { agentId: refine.id, withAnswers: false, corrections: [] });
  await expect.poll(() => paseo.agents.length).toBe(5);
  const second = await paseo.waitForAgent("Refine");
  second.tellCost(1);
  second.endTurn();
  await expect.poll(() => costs()).toEqual([all(7.75), all(6.75), all(0.75), all(0.5), all(2), all(1)]);
});

test("a phase and the run count the cost of all their stages, also of a chat after the finish", async ({
  paseo,
  refine,
  costsAbove,
}) => {
  refine.tellCost(2);
  refine.endTurn();
  await expect.poll(() => costsAbove()).toEqual([all(2), all(2), undefined, undefined]);
  refine.startTurn();
  const implement = await reachImplement(paseo, refine);
  // Spec, Trim and Tickets have told none.
  implement.tellCost(8);
  implement.endTurn();
  await expect.poll(() => costsAbove()).toEqual([atLeast(10), atLeast(2), all(8), undefined]);
  await refine.hear("Why a newsletter?");
  refine.tellCost(2.5);
  refine.endTurn();
  await expect.poll(() => costsAbove()).toEqual([atLeast(10.5), atLeast(2.5), all(8), undefined]);
});

const canceled = { kind: "canceled", reason: "Interrupted" } as const;

test("a cost lacks a part once a later turn was cut short without a figure, until the next one comes", async ({
  paseo,
  refine,
  costs,
  costsAbove,
  pass,
}) => {
  const now = async () => {
    // What Paseo tells of an agent and its hooks come in no fixed order.
    await pass(1);
    return costs();
  };
  refine.tellCost(1);
  refine.endTurn();
  expect(await now()).toEqual([all(1), all(1)]);
  await refine.hear("Why a newsletter?");
  expect(await now()).toEqual([all(1), all(1)]);
  // Paseo goes on repeating the figure of the turn before.
  refine.endTurn(canceled);
  expect(await now()).toEqual([atLeast(1), atLeast(1)]);
  expect(costsAbove()).toEqual([atLeast(1), atLeast(1), undefined, undefined]);
  refine.workWith({ model: "tiny" });
  expect(await now()).toEqual([atLeast(1), atLeast(1)]);
  await paseo.reloadPlugin();
  await pass(5);
  expect(costs()).toEqual([atLeast(1), atLeast(1)]);

  await refine.hear("And how often?");
  expect(await now()).toEqual([atLeast(1), atLeast(1)]);
  refine.tellCost(3);
  refine.endTurn();
  expect(await now()).toEqual([all(3), all(3)]);
  await paseo.reloadPlugin();
  await pass(5);
  expect(costs()).toEqual([all(3), all(3)]);
});

test("a replaced agent keeps lacking the cost of the turn that Retry cut short, and the sums above it too", async ({
  paseo,
  refine,
  costs,
}) => {
  refine.tellCost(1);
  refine.endTurn();
  await refine.hear("Why a newsletter?");
  await paseo.plugin.call(retryRpc, { agentId: refine.id, withAnswers: false, corrections: [] });
  await expect.poll(() => paseo.agents.length).toBe(2);
  await expect.poll(() => refine.isInTurn).toBe(false);
  const second = await paseo.waitForAgent("Refine");
  second.tellCost(2);
  second.endTurn();
  await expect.poll(() => costs()).toEqual([atLeast(3), atLeast(1), all(2)]);
  await paseo.restart();
  expect(costs()).toEqual([atLeast(3), atLeast(1), all(2)]);
});

test.for([false, true])(
  "a cost lacks a part once a restart has cut a later turn off, resumed by Paseo: %s",
  async (resumes, { paseo, refine, costs, pass }) => {
    paseo.config.resumeOnStartup = resumes;
    await pass(0);
    refine.tellCost(1);
    refine.endTurn();
    refine.startTurn();
    await pass(1);
    expect(costs()).toEqual([all(1), all(1)]);
    await paseo.restart();
    await pass(5);
    if (!resumes) refine.startTurn();
    await pass(1);
    expect(costs()).toEqual([atLeast(1), atLeast(1)]);
    refine.tellCost(2);
    refine.endTurn();
    await pass(1);
    expect(costs()).toEqual([all(2), all(2)]);
  },
);

test("a figure counts for its turn whether it comes before or after the hook of the end", async ({
  refine,
  costs,
  pass,
}) => {
  await pass(0);
  refine.tellCost(1);
  refine.endTurn(canceled);
  await pass(1);
  refine.startTurn();
  await pass(1);
  refine.tellCost(2);
  await pass(1);
  refine.endTurn(canceled);
  await pass(1);
  expect(costs()).toEqual([all(2), all(2)]);
  refine.startTurn();
  await pass(1);
  refine.endTurn(canceled);
  await pass(1);
  expect(costs()).toEqual([atLeast(2), atLeast(2)]);
  refine.tellCost(3);
  await pass(1);
  expect(costs()).toEqual([all(3), all(3)]);
});

// Paseo then tells of the end only together with the next turn.
test("the figure of a turn that another one follows at once doesn't count for that one", async ({
  refine,
  costs,
  pass,
}) => {
  await pass(0);
  for (const dollars of [1, 2]) {
    refine.tellCost(dollars);
    refine.endTurn({ kind: "completed" }, { followedAtOnce: true });
    await pass(1);
    expect(costs()).toEqual([all(dollars), all(dollars)]);
  }
  refine.endTurn(canceled);
  await pass(1);
  expect(costs()).toEqual([atLeast(2), atLeast(2)]);
});

test.for([false, true])(
  "a completed turn that cost nothing leaves a cost complete, without an id in its hook: %s",
  async (withoutId, { paseo, refine, costs, pass }) => {
    // Only once the plugin has caught up after its start does it note such an id.
    await new Promise((resolve) => setTimeout(resolve, 700));
    await pass(0);
    refine.tellCost(1);
    refine.endTurn();
    refine.startTurn();
    await pass(1);
    refine.endTurn({ kind: "completed" }, { withoutId });
    await pass(1);
    expect(costs()).toEqual([all(1), all(1)]);
    // Its figure covers what was missing before too.
    refine.startTurn();
    refine.endTurn(canceled);
    await pass(1);
    expect(costs()).toEqual([atLeast(1), atLeast(1)]);
    refine.startTurn();
    refine.endTurn({ kind: "completed" }, { withoutId });
    await pass(1);
    expect(costs()).toEqual([all(1), all(1)]);
    await paseo.reloadPlugin(() => {
      refine.startTurn();
      refine.endTurn();
    });
    await pass(5);
    expect(costs()).toEqual([all(1), all(1)]);
  },
);

// Claude's provider tells a usage without the figure as soon as the turn has got to work.
test("a turn that completes without its figure leaves a cost that lacks a part", async ({ refine, costs, pass }) => {
  await pass(0);
  refine.tellCost(1);
  refine.endTurn();
  refine.startTurn();
  refine.tellCost();
  await pass(1);
  expect(costs()).toEqual([all(1), all(1)]);
  refine.endTurn();
  await pass(1);
  expect(costs()).toEqual([atLeast(1), atLeast(1)]);
});

test.for([
  { isStopped: false, dollars: undefined },
  { isStopped: false, dollars: 2 },
  { isStopped: true, dollars: undefined },
  { isStopped: true, dollars: 2 },
])(
  "a turn that went by without the plugin counts by its figure, run stopped: $isStopped, figure: $dollars",
  async ({ isStopped, dollars }, { paseo, workspaceId, refine, costs, pass }) => {
    await pass(0);
    refine.tellCost(1);
    refine.endTurn();
    if (isStopped) await paseo.plugin.call(stopRunRpc, { workspaceId });
    await pass(1);
    await paseo.reloadPlugin(() => {
      refine.startTurn(human);
      refine.tellCost(dollars);
      refine.endTurn({ kind: "failed", error: { message: "Overloaded" } });
    });
    await pass(5);
    const expected = dollars === undefined ? atLeast(1) : all(dollars);
    expect(costs()).toEqual([expected, expected]);
  },
);

test.for([false, true])(
  "a turn that ended without the plugin and its figure lacks that while the next one runs, begun before: %s",
  async (isKnown, { paseo, refine, costs, pass }) => {
    await pass(0);
    refine.tellCost(1);
    refine.endTurn();
    await pass(1);
    if (isKnown) refine.startTurn();
    await pass(1);
    await paseo.reloadPlugin(() => {
      if (!isKnown) refine.startTurn();
      refine.tellCost();
      refine.endTurn(canceled);
      refine.startTurn();
    });
    await pass(5);
    expect(costs()).toEqual([atLeast(1), atLeast(1)]);
    refine.tellCost(2);
    refine.endTurn();
    await pass(1);
    expect(costs()).toEqual([all(2), all(2)]);
  },
);

test.for([
  { outcome: { kind: "completed" }, later: canceled, isTogether: true },
  { outcome: { kind: "completed" }, later: canceled, isTogether: false },
  { outcome: { kind: "completed" }, later: { kind: "completed" }, isTogether: false },
  { outcome: { kind: "failed", error: { message: "Overloaded" } }, later: canceled, isTogether: true },
  { outcome: { kind: "failed", error: { message: "Overloaded" } }, later: canceled, isTogether: false },
] as const)(
  "late news of a figure doesn't cover a later turn without one, first $outcome.kind, then $later.kind, all news at once: $isTogether",
  async ({ outcome, later, isTogether }, { paseo, refine, costs, pass }) => {
    const holdNews = () => {
      let tellNow = () => {};
      paseo.newsTakes = new Promise((resolve) => (tellNow = resolve));
      return tellNow;
    };
    await pass(0);
    // Under the fake clock, so that the plugin catches up after its start.
    await paseo.reloadPlugin();
    await pass(1);
    refine.tellCost(1);
    refine.endTurn();
    refine.startTurn();
    await pass(1);
    const tellOfFirst = holdNews();
    // Claude's provider tells the figure of a completed turn only together with the end.
    paseo.tellsLate = outcome.kind === "completed";
    refine.tellCost(2);
    paseo.tellsLate = false;
    refine.endTurn(outcome);
    const tellOfSecond = holdNews();
    refine.startTurn();
    refine.tellCost();
    refine.endTurn(later);
    await pass(1);
    tellOfFirst();
    if (!isTogether) await pass(1);
    tellOfSecond();
    await pass(1);
    expect(costs()).toEqual([atLeast(2), atLeast(2)]);
    paseo.newsTakes = undefined;
    refine.startTurn();
    refine.tellCost(3);
    refine.endTurn();
    await pass(1);
    expect(costs()).toEqual([all(3), all(3)]);
  },
);

test.for([
  { outcome: canceled, dollars: 2 },
  { outcome: { kind: "failed", error: { message: "Overloaded" } }, dollars: 2 },
  { outcome: canceled, dollars: undefined },
] as const)(
  "a turn in a stopped run that ended as $outcome.kind before the first hook counts by its figure: $dollars",
  async ({ outcome, dollars }, { paseo, workspaceId, refine, costs, pass }) => {
    await pass(0);
    refine.tellCost(1);
    refine.endTurn();
    await paseo.plugin.call(stopRunRpc, { workspaceId });
    await pass(1);
    // The plugin would end it itself.
    paseo.cannotStop = "This agent hangs";
    await paseo.reloadPlugin(
      () => refine.startTurn(),
      () => {
        refine.tellCost(dollars);
        refine.endTurn(outcome);
      },
    );
    await pass(5);
    const expected = dollars === undefined ? atLeast(1) : all(dollars);
    expect(costs()).toEqual([expected, expected]);
  },
);

test("a repeated figure doesn't cover a turn that failed without the plugin in a stopped run", async ({
  paseo,
  workspaceId,
  refine,
  costs,
  pass,
}) => {
  await pass(0);
  const explorer = await refine.createChild({ title: "Explore", ...child });
  explorer.tellCost(1);
  explorer.endTurn();
  await paseo.plugin.call(stopRunRpc, { workspaceId });
  await pass(1);
  await paseo.reloadPlugin(() => {
    explorer.startTurn(human);
    explorer.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  });
  await pass(5);
  expect(costs()[2]).toEqual(atLeast(1));
  explorer.workWith({ model: "tiny" });
  await pass(1);
  expect(costs()[2]).toEqual(atLeast(1));
});

test("a turn that goes on through a reload keeps the figure that it told before", async ({
  paseo,
  refine,
  costs,
  pass,
}) => {
  await pass(0);
  refine.tellCost(1);
  refine.endTurn();
  refine.startTurn();
  refine.tellCost(2);
  await pass(1);
  await paseo.reloadPlugin();
  await pass(5);
  refine.endTurn(canceled);
  await pass(1);
  expect(costs()).toEqual([all(2), all(2)]);
});

test("an agent that an earlier version stored in a turn gets no mark for lacking the field", async ({
  paseo,
  workspaceId,
  refine,
  costs,
  pass,
}) => {
  await pass(0);
  refine.tellCost(1);
  refine.endTurn();
  await pass(1);
  await paseo.reloadPlugin(() => forget(paseo, workspaceId, "costLacks"));
  await pass(5);
  expect(costs()).toEqual([all(1), all(1)]);
  refine.startTurn();
  await pass(1);
  await paseo.reloadPlugin(() => forget(paseo, workspaceId, "costLacks"));
  await pass(5);
  expect(costs()).toEqual([all(1), all(1)]);
  refine.endTurn(canceled);
  await pass(1);
  expect(costs()).toEqual([all(1), all(1)]);
  expect(storedRun(paseo, workspaceId)).toMatchObject({ format: 1 });
});

test("an older answer of Paseo with a lower cost doesn't make the cost incomplete", async ({
  paseo,
  refine,
  costs,
}) => {
  refine.tellCost(1);
  refine.endTurn();
  await expect.poll(() => costs()).toEqual([all(1), all(1)]);
  await paseo.reloadPlugin();
  let answerNow = () => {};
  paseo.lookUpTakes = new Promise((resolve) => (answerNow = resolve));
  // The plugin's second look after a start comes after half a second.
  await new Promise((resolve) => setTimeout(resolve, 700));
  refine.tellCost(3);
  answerNow();
  await expect.poll(() => costs()).toEqual([all(3), all(3)]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(costs()).toEqual([all(3), all(3)]);
});

test("older news of Paseo with a lower cost doesn't make the cost incomplete", async ({ paseo, refine, costs }) => {
  refine.tellCost(1);
  refine.endTurn();
  await expect.poll(() => costs()).toEqual([all(1), all(1)]);
  await paseo.reloadPlugin();
  let tellNow = () => {};
  paseo.newsTakes = new Promise((resolve) => (tellNow = resolve));
  refine.tellCost(2);
  refine.tellCost(3);
  // The answer to the plugin's second look after a start, half a second later, comes first.
  await expect.poll(() => costs()).toEqual([all(3), all(3)]);
  tellNow();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(costs()).toEqual([all(3), all(3)]);
});

test("a cost that starts again after a restart stays incomplete, on each line above it too", async ({
  paseo,
  workspaceId,
  refine,
  costs,
  costsAbove,
}) => {
  refine.tellCost(3);
  refine.endTurn();
  await expect.poll(() => costs()).toEqual([all(3), all(3)]);
  expect(storedRun(paseo, workspaceId)).toMatchObject({ format: 1 });
  await paseo.restart();
  expect(costs()).toEqual([all(3), all(3)]);
  // A session that goes on with its earlier total.
  refine.startTurn();
  refine.tellCost(3.5);
  await expect.poll(() => costs()).toEqual([all(3.5), all(3.5)]);
  await paseo.restart();
  // One that doesn't know it.
  refine.startTurn();
  refine.tellCost(1);
  refine.endTurn();
  await expect.poll(() => costs()).toEqual([atLeast(3.5), atLeast(3.5)]);
  expect(costsAbove()).toEqual([atLeast(3.5), atLeast(3.5), undefined, undefined]);
  refine.tellCost(4);
  await expect.poll(() => costs()).toEqual([atLeast(4), atLeast(4)]);
  await paseo.reloadPlugin();
  expect(costs()).toEqual([atLeast(4), atLeast(4)]);
  expect(storedRun(paseo, workspaceId)).toMatchObject({ format: 1 });
});

test("a cost that started again while the plugin was away is incomplete", async ({ paseo, refine, costs }) => {
  refine.tellCost(3);
  refine.endTurn();
  await expect.poll(() => costs()).toEqual([all(3), all(3)]);
  await paseo.reloadPlugin(() => refine.tellCost(1));
  await expect.poll(() => costs()).toEqual([atLeast(3), atLeast(3)]);
});

test("a cost that Paseo told while the plugin was away counts", async ({ paseo, refine, costs }) => {
  await paseo.reloadPlugin(async () => {
    refine.tellCost(3);
    const explorer = await refine.createChild({ title: "Explore", ...child });
    explorer.tellCost(0.5);
    explorer.endTurn();
    refine.endTurn();
  });
  await expect.poll(() => costs()).toEqual([all(3.5), all(3.5), all(0.5)]);
});

test("an agent from before the update never gets a cost, and the sums above it leave it out", async ({
  paseo,
  workspaceId,
  refine,
  costs,
  costsAbove,
}) => {
  await paseo.reloadPlugin(() => forgetStats(paseo, workspaceId));
  refine.tellCost(9);
  refine.endTurn();
  refine.startTurn();
  const reader = await refine.createChild({ title: "Read", ...child });
  reader.tellCost(0.5);
  reader.endTurn();
  await expect.poll(() => costs()).toEqual([all(0.5), undefined, all(0.5)]);
  expect(costsAbove()).toEqual([all(0.5), all(0.5), undefined, undefined]);
});
