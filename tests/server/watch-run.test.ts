import { allRunsSubscription, runSubscription, startRunRpc } from "../../shared/run";
import { triedSkills } from "../../server/skills";
import { expect, git, test } from "./test";

const { commit, date } = triedSkills;
const work = "Visitors leave their address to get the newsletter";
const notStarted = ["Spec", "Trim", "Tickets", "Implement", "Settle", "PR", "Merge", "Rollout"].map((name) => ({
  name,
  state: "not started",
  agents: [],
}));

// The Run tab is open before the run starts, and a phone opens it later: both show the same.
test("the Run tab gets the whole run at first and after every change", async ({ paseo, workspaceId }) => {
  const early = paseo.plugin.watch(runSubscription, { workspaceId });
  expect(early.events).toEqual([{ run: null }]);

  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const { id } = await paseo.waitForAgent("Refine");
  const stats = { times: { working: 0, elapsed: 0 }, uses: [{ provider: "fake", model: "large" }] };
  const refine = {
    name: "Refine",
    state: "running",
    stats,
    agents: [
      {
        id,
        name: "Refine",
        state: "running",
        stats,
        failure: [],
        startedWith: work,
        skills: { from: "tried", commit, date },
        created: true,
        retry: { questions: 0, answers: 0, references: [] },
        round: null,
        sentRounds: [],
        children: [],
      },
    ],
  };
  const settable = { stage: "refine", working: ["Refine"], tickets: [] };
  const sums = { times: stats.times };
  await expect
    .poll(() => early.events.at(-1))
    .toEqual({
      run: {
        work,
        stages: [refine, ...notStarted],
        stats: sums,
        phaseStats: { Plan: sums },
        settable,
        summary: null,
      },
    });

  const late = paseo.plugin.watch(runSubscription, { workspaceId });
  expect(late.events).toEqual([early.events.at(-1)]);
});

// A provider can take seconds to open an agent, and until then there is no chat to show.
test("the Run tab hears when Paseo has created the agent", async ({ paseo, workspaceId }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const created = () => events.at(-1)?.run?.stages[0]?.agents[0]?.created;
  expect(created()).toBe(false);
  await expect.poll(created).toBe(true);
});

test("a workspace hears nothing of another one's run", async ({ paseo, workspaceId }) => {
  const other = paseo.plugin.watch(runSubscription, { workspaceId: "wks_2" });
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  await paseo.waitForAgent("Refine");
  expect(other.events).toEqual([{ run: null }]);
});

// Paseo's call ends after two minutes, whatever became of the agent.
test("an agent that started counts as started, also when the call for it failed", async ({ paseo, workspaceId }) => {
  paseo.answerLost = "Timed out";
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  await paseo.waitForAgent("Refine");
  // Time for an error that must not come.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(events.at(-1)?.run?.stages[0]?.agents[0]).toMatchObject({ created: true, failure: [] });
});

// Two devices can send the command at the same moment. Whichever is checked first wins.
test("a workspace gets one run only", async ({ paseo, workspaceId }) => {
  const { events } = paseo.plugin.watch(runSubscription, { workspaceId });
  const start = async (text: string) => {
    const { reasons } = await paseo.plugin.call(startRunRpc, { workspaceId, work: text });
    return { text, titles: reasons.map(({ title }) => title) };
  };
  const starts = await Promise.all([start(work), start("Something else")]);
  const [winner, loser] = starts.toSorted((a, b) => a.titles.length - b.titles.length);
  expect(winner?.titles).toEqual([]);
  expect(loser?.titles).toEqual(["This workspace already has a run"]);

  await paseo.waitForAgent("Refine");
  expect(paseo.agents).toHaveLength(1);
  expect(events.at(-1)?.run?.work).toBe(winner?.text);
});

const question = { title: "By mail?", body: "Decide this", recommended: "Yes" };

// The badges and header buttons of all workspaces live on it.
test("the workspace list gets where every run stands, whenever that changes", async ({ paseo, workspaceId }) => {
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  expect(events).toEqual([{ runs: [] }]);
  const stands = async (standing: object) =>
    expect
      .poll(() => events.at(-1))
      .toEqual({ runs: [{ workspaceId, stage: "Refine", questions: 0, ...standing }], isChange: true });

  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  await stands({ state: "running" });
  await refine.callTool("deliverer_ask", { questions: [question, question] });
  await stands({ state: "waiting", questions: 2 });
  refine.endTurn({ kind: "failed", error: { message: "Overloaded" } });
  await stands({ state: "failed", questions: 2 });
  await refine.hear("Close the questions");
  await refine.callTool("deliverer_ask", { questions: [] });
  await stands({ state: "running" });
  refine.endTurn();
  await stands({ state: "waiting" });

  await refine.hear("Go on");
  await refine.callTool("deliverer_report", { briefing: "https://github.com/slamdev/newsletter/issues/7" });
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  await stands({ stage: "Spec", state: "running" });
  // Never "finished" between two stages, and nothing is said twice.
  expect(events.flatMap(({ runs }) => runs).map(({ state }) => state)).not.toContain("finished");
  events.forEach((event, index) => expect(event).not.toEqual(events[index - 1]));
  expect(paseo.plugin.watch(allRunsSubscription, {}).events).toEqual([{ runs: events.at(-1)?.runs }]);
});

// There can be hundreds of runs, and nothing ever removes one.
test("the workspace list gets only the run that has changed", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  const { directory } = paseo.workspace(workspaceId);
  const other = "wks_2";
  git(directory, "worktree", "add", "--quiet", "-b", "flyer", `${directory}-2`);
  paseo.workspaces.push({ id: other, directory: `${directory}-2` });
  await paseo.plugin.call(startRunRpc, { workspaceId: other, work: "Something else" });
  await expect.poll(() => paseo.agents.length).toBe(2);
  const { events } = paseo.plugin.watch(allRunsSubscription, {});
  const named = () => events.map(({ runs }) => runs.map((run) => run.workspaceId));
  expect(named()).toEqual([[workspaceId, other]]);
  await refine.callTool("deliverer_ask", { questions: [question] });
  await expect.poll(() => events.at(-1)?.runs[0]?.questions).toBe(1);
  expect(new Set(named().slice(1).flat())).toEqual(new Set([workspaceId]));
});
