import { vi } from "vitest";
import { changeAnswerRpc, saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import { continueRunRpc, type RunView, runSubscription, startRunRpc, stopRunRpc } from "../../shared/run";
import { human, system } from "./stand-in/accounts";
import type { Agent } from "./stand-in/agents";
import { expect, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const report = { briefing: "https://github.com/slamdev/newsletter/issues/1" };
const question = { title: "By mail?", body: "Decide this", recommended: "Yes" };

const CARRY_ON =
  "A restart of Paseo cut off your last turn. Carry on where you left off. A command that was cut off has to be started again.";
const STOPPED =
  "The user stopped this run and has now continued it. Carry on where you left off. A command that was cut off has to be started again.";
const REMINDER = expect.stringMatching(/^Your turn ended without a question and without a report\./);
const UNREAD = { isError: true, text: expect.stringContaining("a message waits for you") };
const ACCEPTED = { text: "Accepted. The run moves on without you. End your turn." };

const byItself = { byItself: true };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// For what must not happen.
const aWhile = () => wait(300);
// Longer than a message may take from Paseo's queue to the chat.
const untilFound = () => wait(2_300);

const heard = (agent: Agent) => agent.messages.map(({ text }) => text);

const test = base.extend<{
  refine: Agent;
  stop: () => Promise<void>;
  goOn: () => Promise<void>;
  run: () => RunView | null | undefined;
  // Has the agent ask, end its turn and get this answer, which it works on.
  answered: (text: string) => Promise<void>;
  change: (text: string) => Promise<string | null>;
}>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
  // Until every agent has stopped.
  stop: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(stopRunRpc, { workspaceId });
      await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
    }),
  goOn: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(continueRunRpc, { workspaceId });
    }),
  run: async ({ paseo, workspaceId }, use) =>
    use(() => {
      const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
      close();
      return events[0]?.run;
    }),
  answered: async ({ paseo, refine, run }, use) =>
    use(async (text) => {
      await refine.callTool("deliverer_ask", { questions: [question] });
      refine.endTurn();
      const target = { agentId: refine.id, roundId: run()?.stages[0]?.agents[0]?.round?.id ?? "" };
      await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [{ picks: [], text }] });
      expect(await paseo.plugin.call(sendAnswersRpc, target)).toEqual({ refused: null });
      refine.startTurn();
    }),
  change: async ({ paseo, refine, run }, use) =>
    use(async (text) => {
      const roundId = run()?.stages[0]?.agents[0]?.sentRounds[0]?.id ?? "";
      const answer = { picks: [], text };
      return (await paseo.plugin.call(changeAnswerRpc, { agentId: refine.id, roundId, question: 0, answer })).refused;
    }),
});

// Paseo puts it into the running turn and tells nobody.
test("a message that the human sends at once after all is answered in a stopped run", async ({ refine, stop }) => {
  await stop();
  await refine.hear("What were you doing?");
  refine.sendNow(await refine.queueUp("And what is left?"));
  await untilFound();
  refine.endTurn();
  refine.startTurn(system, byItself);
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

test("a changed answer that the human sends at once after all keeps no report back", async ({
  refine,
  answered,
  change,
}) => {
  await answered("No");
  await change("Yes");
  expect(await refine.callTool("deliverer_report", report)).toEqual(UNREAD);
  refine.sendNow(refine.queue.items[0]?.id ?? "");
  await aWhile();
  expect(await refine.callTool("deliverer_report", report)).toEqual(ACCEPTED);
});

test("the second of two messages that waited is answered in a stopped run too", async ({ refine, stop }) => {
  await stop();
  await refine.hear("What were you doing?");
  await refine.queueUp("What is left?");
  refine.endTurn();
  refine.startTurn(human);
  await refine.queueUp("And which part is the hardest?");
  await untilFound();
  refine.endTurn();
  refine.startTurn(human);
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

test("a report is refused while the second of two messages waits", async ({ refine }) => {
  await refine.queueUp("Say it in one sentence");
  refine.endTurn();
  refine.startTurn(human);
  await refine.queueUp("In plain words");
  await untilFound();
  expect(await refine.callTool("deliverer_report", report)).toEqual(UNREAD);
});

test("a changed answer keeps the report back also after another message has come before it", async ({
  refine,
  answered,
  change,
}) => {
  await answered("No");
  await change("Yes");
  await refine.hear("Go on");
  expect(await refine.callTool("deliverer_report", report)).toEqual(UNREAD);
  refine.endTurn();
  refine.startTurn();
  expect(await refine.callTool("deliverer_report", report)).toEqual(ACCEPTED);
});

test("a wake is stopped after the human took back a message while the plugin was away", async ({
  paseo,
  refine,
  stop,
}) => {
  await stop();
  await refine.hear("What is left?");
  const id = await refine.queueUp("And when did you ask them?");
  await paseo.reloadPlugin(() => refine.unqueue(id));
  await untilFound();
  refine.endTurn();
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
});

test("a message that got its turn while the plugin was away is answered, and nothing after it", async ({
  paseo,
  refine,
  stop,
}) => {
  await stop();
  await refine.hear("What is left?");
  await refine.queueUp("And when did you ask them?");
  await paseo.reloadPlugin(() => {
    refine.endTurn();
    refine.startTurn(human);
  });
  await untilFound();
  expect(refine.isInTurn).toBe(true);
  refine.endTurn();
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
});

// Paseo waits until the turn runs and puts the second one into it.
test("two quick messages to an agent that is still starting are both answered in a stopped run", async ({
  refine,
  stop,
}) => {
  await stop();
  await refine.write("What were you doing?", { into: "running turn" });
  await refine.write("And what is left?", { into: "running turn" });
  refine.startTurn(human);
  refine.endTurn();
  refine.startTurn(system, byItself);
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

// Paseo finds no turn to put it into and begins one.
test("a message that just missed the end of an answer is answered in a stopped run", async ({ refine, stop }) => {
  await stop();
  await refine.hear("What were you doing?");
  await refine.hear("And what is left?", { into: "running turn", meanwhile: () => refine.endTurn() });
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

test("a message into an answer is answered too if the plugin is reloaded before that ends", async ({
  paseo,
  refine,
  stop,
}) => {
  await stop();
  await refine.hear("What were you doing?");
  await refine.hear("And what is left?", { into: "running turn" });
  await paseo.reloadPlugin();
  refine.endTurn();
  refine.startTurn(system, byItself);
  await aWhile();
  expect(refine.isInTurn).toBe(true);
});

test("a message to an agent that is about to begin makes its first turn no mere reply", async ({
  paseo,
  workspaceId,
}) => {
  let begin = () => {};
  paseo.promptTakes = new Promise((resolve) => (begin = resolve));
  await paseo.plugin.call(startRunRpc, { workspaceId, work });
  const refine = await paseo.waitForAgent("Refine");
  await refine.write("Keep it short", { into: "running turn" });
  begin();
  await expect.poll(() => refine.isInTurn).toBe(true);
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

// Such as a command that the provider runs beside the turn.
test("a message that no turn begins for keeps nothing waiting after a while", async ({ refine, stop, pass }) => {
  await pass(0);
  await refine.write("/compact");
  expect(await refine.callTool("deliverer_report", report)).toEqual(UNREAD);
  await stop();
  await refine.write("/compact");
  await pass(151);
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
});

test("a report is accepted once no turn can begin any more for what the human wrote", async ({ refine, pass }) => {
  await pass(0);
  await refine.write("/compact");
  await pass(151);
  expect(await refine.callTool("deliverer_report", report)).toEqual(ACCEPTED);
});

test("a wake is stopped after the human stopped the answer before it began", async ({ refine, stop }) => {
  await stop();
  await refine.write("Who has not reviewed yet?");
  refine.loseItsPrompt({ kind: "canceled", reason: "Interrupted" });
  refine.startTurn();
  await expect.poll(() => refine.isInTurn).toBe(false);
});

test("what the human wrote into a turn that the stop cut off is repeated, unless the agent went on after it", async ({
  refine,
  stop,
  goOn,
}) => {
  await refine.hear("Not by mail, use the feed", { into: "running turn" });
  refine.runCommand();
  refine.say();
  await refine.hear("And only for members", { into: "running turn" });
  await stop();
  await goOn();
  await expect.poll(() => heard(refine)).toHaveLength(1);
  const [message] = heard(refine);
  expect(message).toMatch(STOPPED);
  expect(message).toContain("And only for members");
  expect(message).not.toContain("use the feed");
});

// Claude reads it at its next step only, and what it still says and does before that stands below it.
test.for(["the stop", "a restart of Paseo"])(
  "what the human wrote into a step that %s cut off is repeated",
  async (what, { paseo, refine, stop, goOn }) => {
    await refine.hear("Not by mail, use the feed", { into: "running turn" });
    refine.say("I look at the tests first");
    refine.runCommand();
    if (what === "the stop") {
      await stop();
      await goOn();
    } else {
      await paseo.restart();
    }
    await expect.poll(() => heard(refine)).toHaveLength(1);
    expect(heard(refine)[0]).toContain("Not by mail, use the feed");
  },
);

test("what the human wrote into a turn is not repeated once a later turn has taken it in", async ({
  refine,
  stop,
  goOn,
}) => {
  await refine.hear("Not by mail, use the feed", { into: "running turn" });
  refine.endTurn();
  refine.startTurn(system, byItself);
  await stop();
  await goOn();
  await expect.poll(() => heard(refine)).toEqual([STOPPED]);
});

test("a reply that the stop cut off goes on while a question round is open", async ({ refine, stop, goOn }) => {
  await refine.callTool("deliverer_ask", { questions: [question] });
  refine.endTurn();
  await refine.hear("Which of them matters most?");
  refine.runCommand();
  await stop();
  refine.tellOfCutOffCommand();
  await goOn();
  await expect.poll(() => heard(refine)).toHaveLength(1);
  const [message] = heard(refine);
  expect(message).toMatch(STOPPED);
  expect(message).toContain("Your questions are still open");
  expect(message).not.toContain("Which of them matters most?");
});

test("a message that the stop cut off is repeated while a question round is open", async ({ refine, stop, goOn }) => {
  await refine.callTool("deliverer_ask", { questions: [question] });
  refine.endTurn();
  refine.isSilent = true;
  await refine.hear("Which of them matters most?");
  await stop();
  await goOn();
  await expect.poll(() => heard(refine)).toHaveLength(1);
  const [message] = heard(refine);
  expect(message).toContain("Which of them matters most?");
  expect(message).toContain("Your questions are still open");
  // It waits for the answers again, and gets no reminder.
  refine.endTurn();
  await aWhile();
  expect(heard(refine)).toHaveLength(1);
});

test.for(["the stop", "a restart of Paseo"])(
  "answers that %s cut off before the agent took them in are repeated",
  async (what, { paseo, refine, stop, goOn, answered }) => {
    refine.isSilent = true;
    await answered("Not by mail");
    if (what === "the stop") {
      await stop();
      await goOn();
    } else {
      await paseo.restart();
    }
    await expect.poll(() => heard(refine)).toHaveLength(2);
    const [answers = "", next] = heard(refine);
    expect(next).toMatch(what === "the stop" ? STOPPED : CARRY_ON);
    expect(next).toContain(answers);
  },
);

test("a change that is refused leaves the one before it that is still on its way", async ({
  paseo,
  refine,
  run,
  answered,
  change,
}) => {
  await answered("30 days");
  const now = () => run()?.stages[0]?.agents[0]?.sentRounds[0]?.answers[0]?.text;
  let deliver = () => {};
  paseo.sendTakes = new Promise((resolve) => (deliver = resolve));
  const first = change("60 days");
  await expect.poll(now).toBe("60 days");
  await aWhile();
  paseo.sendTakes = undefined;
  paseo.cannotSend = "Blocked by a rule";
  expect(await change("90 days")).not.toBeNull();
  paseo.cannotSend = undefined;
  deliver();
  expect(await first).toBeNull();
  expect(now()).toBe("60 days");
  expect(heard(refine).join()).not.toContain("90 days");
});

test("a stage that has reported moves on although Paseo holds back Continue's message", async ({
  paseo,
  refine,
  stop,
  goOn,
}) => {
  await refine.callTool("deliverer_report", report);
  await refine.hear("One more thing");
  await stop();
  paseo.cannotOpen = true;
  await goOn();
  await paseo.waitForAgent("Spec");
});

test("after a message that Paseo held back, Continue names no failed turn", async ({
  paseo,
  refine,
  run,
  goOn,
  answered,
  change,
}) => {
  await answered("No");
  refine.endTurn();
  await expect.poll(() => heard(refine).at(-1)).toEqual(REMINDER);
  refine.startTurn();
  refine.endTurn();
  paseo.cannotOpen = true;
  await change("Yes");
  await expect.poll(() => run()?.stages[0]?.state).toBe("failed");
  paseo.cannotOpen = false;
  await goOn();
  await expect
    .poll(() => heard(refine).at(-1))
    .toMatch(/^The last message to you could not be handed on until now, and comes with this one\./);
});

test("a changed answer that waited when the run's workspace was archived is sent again", async ({
  paseo,
  workspaceId,
  refine,
  goOn,
  answered,
  change,
}) => {
  await answered("No");
  await change("Yes");
  const correction = heard(refine).at(-1);
  const workspace = paseo.workspace(workspaceId);
  await paseo.archiveWorkspace(workspaceId, { force: true });
  await untilFound();
  paseo.restoreWorkspace(workspace);
  await goOn();
  await expect.poll(() => heard(refine).slice(2)).toContain(correction);
});

test("a changed answer that the human takes back in the chat is as it was", async ({
  refine,
  run,
  answered,
  change,
}) => {
  await answered("No");
  await change("Yes");
  const now = () => run()?.stages[0]?.agents[0]?.sentRounds[0]?.answers[0]?.text;
  expect(now()).toBe("Yes");
  refine.unqueue(refine.queue.items[0]?.id ?? "");
  await expect.poll(now).toBe("No");
  expect(await refine.callTool("deliverer_report", report)).toEqual(ACCEPTED);
});

test.for([
  { why: "Blocked by a rule", tries: 1 },
  { why: "Daemon client closed", tries: 2 },
])("a message that fails with “$why” is tried $tries time(s)", async ({ why, tries }, { paseo, answered, change }) => {
  await answered("No");
  const asked = vi.spyOn(paseo, "admitMessage");
  paseo.cannotSend = why;
  expect(await change("Yes")).not.toBeNull();
  expect(asked).toHaveBeenCalledTimes(tries);
});

test.for(["Agent manager is shutting down", "Agent message delivery is closed"])(
  "a message that Paseo refuses with “%s” goes out after its next start",
  async (why, { paseo, refine, run }) => {
    await paseo.restart(() => (paseo.cannotSend = why));
    await wait(800);
    expect(heard(refine)).toEqual([]);
    expect(run()?.stages[0]?.state).toBe("running");
    await paseo.restart(() => (paseo.cannotSend = undefined));
    await expect.poll(() => heard(refine)).toEqual([CARRY_ON]);
  },
);

test("a changed answer whose turn fails after the report fails its stage, and Continue brings it back", async ({
  paseo,
  refine,
  run,
  goOn,
  answered,
  change,
}) => {
  await answered("Until noon");
  await refine.callTool("deliverer_report", report);
  refine.endTurn();
  await paseo.waitForAgent("Spec");
  await change("Until the day before");
  refine.startTurn();
  refine.endTurn({ kind: "failed", error: { message: "Please log in" } });
  await expect.poll(() => run()?.stages[0]?.state).toBe("failed");
  await expect.poll(() => paseo.notifications.map(({ title }) => title)).toContain("Refine failed");
  await goOn();
  await expect.poll(() => heard(refine).at(-1)).toMatch(/^Your last turn failed: Please log in\./);
  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => run()?.stages[0]?.state).toBe("finished");
});
