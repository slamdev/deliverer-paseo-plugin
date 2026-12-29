import { type Answer, changeAnswerRpc, type RoundView, saveAnswersRpc, sendAnswersRpc } from "../../shared/questions";
import { runSubscription, startRunRpc } from "../../shared/run";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { expect, test as base } from "./test";

const nothing = { picks: [], text: "" };
const cancel = {
  title: "How late a table can be cancelled",
  body: "The kitchen buys fresh food **in the morning**.",
  options: [{ label: "The day before" }, { label: "Two hours before", detail: "Some food is wasted" }],
  recommended: "The day before",
  why: "Nothing is bought by then.",
};
const reminders = {
  title: "Who gets a reminder",
  body: "By mail, a day ahead.",
  options: [{ label: "Guests" }, { label: "The kitchen" }, { label: "Nobody" }],
  multiple: true,
  recommended: "Guests",
};
const size = { title: "The largest party", body: "The biggest table has ten seats.", recommended: "Ten" };

const STORED =
  "The user sees the questions now. End your turn with one short sentence, without repeating them. If they write a message instead of answering, reply to it: the questions stay open. If that message settles some of them, call this tool again with only those still open, or with an empty list.";

// The agent of a run's first stage, and what the Run tab shows of its questions.
const test = base.extend<{
  refine: Agent;
  openRound: () => RoundView | null | undefined;
  sentRounds: () => RoundView[] | undefined;
}>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work: "Visitors book a table" });
    await use(await paseo.waitForAgent("Refine"));
  },
  openRound: async ({ paseo, workspaceId }, use) => use(() => firstAgent(paseo, workspaceId)?.round),
  sentRounds: async ({ paseo, workspaceId }, use) => use(() => firstAgent(paseo, workspaceId)?.sentRounds),
});

function firstAgent(paseo: Paseo, workspaceId: string) {
  const { events, close } = paseo.plugin.watch(runSubscription, { workspaceId });
  close();
  return events[0]?.run?.stages[0]?.agents[0];
}

function save(paseo: Paseo, { id }: Agent, round: RoundView | null | undefined, answers: (Answer | null)[]) {
  return paseo.plugin.call(saveAnswersRpc, { agentId: id, roundId: round?.id ?? "", answers });
}

async function answer(...[paseo, agent, round, answers]: Parameters<typeof save>) {
  await save(paseo, agent, round, answers);
  return paseo.plugin.call(sendAnswersRpc, { agentId: agent.id, roundId: round?.id ?? "" });
}

const ask = (agent: Agent, ...questions: unknown[]) => agent.callTool("deliverer_ask", { questions });

test("a question round reaches the Run tab, and the agent is told to end its turn", async ({ refine, openRound }) => {
  expect(openRound()).toBeNull();
  expect(await ask(refine, cancel, reminders, size)).toEqual({ text: STORED });
  expect(openRound()).toEqual({
    id: expect.any(String),
    number: 1,
    questions: [cancel, reminders, size],
    answers: [nothing, nothing, nothing],
  });
});

test("the question tool is described word for word", async ({ refine }) => {
  expect(refine.describe("deliverer_ask")).toBe(
    "Ask the user. This is the only way your questions reach them. Pass a whole round at once. The call returns immediately. Then end your turn: the answers arrive as your next message, perhaps hours later. A new call replaces the questions still open, and an empty list closes them.",
  );
});

// Claude leaves out a field at times. Paseo tells it what is missing.
test("a round in a wrong form reaches nobody", async ({ refine, openRound }) => {
  const { recommended: _, ...withoutRecommendation } = cancel;
  expect(await ask(refine, withoutRecommendation)).toMatchObject({ isError: true });
  expect(openRound()).toBeNull();
});

// Each device sends only what was changed on it, so neither takes back what the other saved.
test("answers are saved as they are given, from any device", async ({ paseo, workspaceId, refine, openRound }) => {
  await ask(refine, cancel, reminders, size);
  const desktop = paseo.plugin.watch(runSubscription, { workspaceId });
  const picked = { picks: ["The day before"], text: "" };
  const typed = { picks: ["Guests", "The kitchen"], text: "But not the waiters" };

  expect(await save(paseo, refine, openRound(), [picked, null, null])).toEqual({ refused: null });
  expect(await save(paseo, refine, openRound(), [null, typed, null])).toEqual({ refused: null });
  expect(desktop.events.at(-1)?.run?.stages[0]?.agents[0]?.round?.answers).toEqual([picked, typed, nothing]);

  const before = openRound();
  await paseo.reloadPlugin();
  expect(openRound()).toEqual(before);
});

test("the answers become the agent's next message, and the round is over", async ({ paseo, refine, openRound }) => {
  await ask(refine, cancel, reminders, size);
  await answer(paseo, refine, openRound(), [
    { picks: ["Two hours before"], text: "" },
    { picks: ["Guests", "The kitchen"], text: "But not the waiters\n" },
    { picks: [], text: "Twelve, with a second table" },
  ]);
  expect(openRound()).toBeNull();
  expect(refine.messages).toEqual([
    {
      text: `Answers to round 1 (3 of 3)

**How late a table can be cancelled**
Two hours before

**Who gets a reminder**
Guests, The kitchen - But not the waiters

**The largest party**
Twelve, with a second table`,
      // Without this, Paseo would stop a turn that still runs.
      options: expect.objectContaining({ activeTurnBehavior: "queue" }),
    },
  ]);
});

test("the message names what is still unanswered", async ({ paseo, refine, openRound }) => {
  await ask(refine, cancel, reminders, size);
  await answer(paseo, refine, openRound(), [null, { picks: ["Nobody"], text: "" }, { picks: [], text: " " }]);
  expect(refine.messages.at(-1)?.text).toBe(`Answers to round 1 (1 of 3)

**Who gets a reminder**
Nobody

Not answered yet: "How late a table can be cancelled", "The largest party". Do not assume an answer. Ask again in your next round.`);

  await ask(refine, cancel, size);
  expect(openRound()).toMatchObject({ number: 2, questions: [cancel, size], answers: [nothing, nothing] });
});

test("a new call replaces the open round, and an empty one closes it", async ({ paseo, refine, openRound }) => {
  await ask(refine, cancel, reminders);
  const first = openRound();
  await ask(refine, size);
  expect(openRound()).toMatchObject({ number: 1, questions: [size], answers: [nothing] });
  // A device may not have heard of the new round yet.
  const late = { agentId: refine.id, roundId: first?.id ?? "" };
  const refused = "These questions are no longer open.";
  expect(await paseo.plugin.call(saveAnswersRpc, { ...late, answers: [nothing, nothing] })).toEqual({ refused });
  expect(await paseo.plugin.call(sendAnswersRpc, late)).toEqual({ refused });

  expect(await ask(refine)).toEqual({ text: "No questions are open now." });
  expect(openRound()).toBeNull();
  expect(refine.messages).toEqual([]);
});

test("a question that comes again in a new round keeps its answer", async ({ paseo, refine, openRound }) => {
  await ask(refine, cancel, reminders, size);
  const ofGuests = { picks: ["Guests"], text: "Not on Mondays" };
  await save(paseo, refine, openRound(), [{ picks: ["The day before"], text: "" }, ofGuests, null]);
  await ask(refine, { ...cancel, body: "The kitchen buys fresh food the day before." }, size, reminders);
  expect(openRound()?.answers).toEqual([nothing, nothing, ofGuests]);
});

// A page that was offline saves late, and the human can have gone on with another device meanwhile.
test("an answer that was made on another one than the stored one is not saved", async ({
  paseo,
  refine,
  openRound,
}) => {
  await ask(refine, cancel, reminders, size);
  const target = { agentId: refine.id, roundId: openRound()?.id ?? "" };
  const phone = { picks: ["Two hours before"], text: "" };
  await save(paseo, refine, openRound(), [phone, null, null]);
  const guests = { picks: ["Guests"], text: "" };
  const late = { ...target, answers: [{ picks: [], text: "Until noo" }, guests, null] };
  expect(await paseo.plugin.call(saveAnswersRpc, { ...late, madeOn: [nothing, nothing, null] })).toEqual({
    refused: null,
    overtakenBy: [phone, null, null],
  });
  expect(openRound()?.answers).toEqual([phone, guests, nothing]);

  // The same answer again is no other one.
  const again = { ...target, answers: [phone, null, null], madeOn: [nothing, null, null] };
  expect(await paseo.plugin.call(saveAnswersRpc, again)).toEqual({ refused: null });
  const noon = { picks: [], text: "Until noon" };
  await paseo.plugin.call(saveAnswersRpc, { ...target, answers: [noon, null, null], madeOn: [phone, null, null] });
  expect(openRound()?.answers).toEqual([noon, guests, nothing]);
  // A page from before an update of the plugin doesn't say what its answers were made on.
  expect(await save(paseo, refine, openRound(), [phone, null, null])).toEqual({ refused: null });
  expect(openRound()?.answers).toEqual([phone, guests, nothing]);
});

// An update of the plugin can cut off a call that was already stored, and the agent then calls again.
test("the same round again counts as the first one", async ({ paseo, refine, openRound }) => {
  await ask(refine, cancel, size);
  await save(paseo, refine, openRound(), [null, { picks: ["Ten"], text: "" }]);
  const before = openRound();
  expect(await ask(refine, cancel, size)).toEqual({ text: STORED });
  expect(openRound()).toEqual(before);
});

// Two devices can send at the same moment.
test("a round is sent once", async ({ paseo, refine, openRound }) => {
  await ask(refine, size);
  await save(paseo, refine, openRound(), [{ picks: ["Ten"], text: "" }]);
  const target = { agentId: refine.id, roundId: openRound()?.id ?? "" };
  const send = () => paseo.plugin.call(sendAnswersRpc, target);
  const results = await Promise.all([send(), send()]);
  expect(results.map(({ refused }) => refused)).toEqual([null, "These questions are no longer open."]);
  expect(refine.messages).toHaveLength(1);
});

test("answers that did not reach the agent can be sent again", async ({ paseo, refine, openRound }) => {
  await ask(refine, size);
  paseo.cannotSend = "The provider is switched off";
  const { refused } = await answer(paseo, refine, openRound(), [{ picks: ["Ten"], text: "" }]);
  expect(refused).toBe("The answers did not reach the agent: The provider is switched off");
  expect(openRound()).toMatchObject({ number: 1, answers: [{ picks: ["Ten"], text: "" }] });

  paseo.cannotSend = undefined;
  expect(await answer(paseo, refine, openRound(), [null])).toEqual({ refused: null });
  expect(refine.messages).toHaveLength(1);
});

// Its turn still runs while Paseo takes the message, so it can ask again before the failure is known.
test("answers that never arrived don't count as sent when the agent has asked again", async ({
  paseo,
  refine,
  openRound,
}) => {
  await ask(refine, cancel);
  let fail = () => {};
  paseo.sendTakes = new Promise((resolve) => (fail = resolve));
  paseo.cannotSend = "The provider is switched off";
  const sending = answer(paseo, refine, openRound(), [{ picks: ["The day before"], text: "" }]);
  await expect.poll(openRound).toBeNull();
  await ask(refine, size);
  fail();
  expect((await sending).refused).toContain("The provider is switched off");

  // What the agent asked last is open, and closing it leaves nothing open.
  expect(openRound()).toMatchObject({ questions: [size], answers: [nothing] });
  await ask(refine);
  expect(openRound()).toBeNull();
  await ask(refine, reminders);
  expect(openRound()).toMatchObject({ number: 1, questions: [reminders] });
});

test("sent rounds stay, with what was not answered, also after a reload", async ({
  paseo,
  refine,
  openRound,
  sentRounds,
}) => {
  await ask(refine, cancel, size);
  expect(sentRounds()).toEqual([]);
  const picked = { picks: ["The day before"], text: "" };
  await answer(paseo, refine, openRound(), [picked, null]);
  await ask(refine, size);
  const first = { id: expect.any(String), number: 1, questions: [cancel, size], answers: [picked, nothing] };
  expect(sentRounds()).toEqual([first]);

  await answer(paseo, refine, openRound(), [{ picks: ["Ten"], text: "" }]);
  await paseo.reloadPlugin();
  expect(sentRounds()).toEqual([first, expect.objectContaining({ number: 2, questions: [size] })]);
});

test("a changed answer reaches the agent as a correction", async ({ paseo, refine, openRound, sentRounds }) => {
  await ask(refine, cancel, reminders);
  const guests = { picks: ["Guests"], text: "" };
  await answer(paseo, refine, openRound(), [{ picks: ["The day before"], text: "" }, guests]);
  const target = { agentId: refine.id, roundId: sentRounds()?.[0]?.id ?? "", question: 0 };
  // The agent has gone on, and its new questions stay open.
  await ask(refine, size);

  const changed = { picks: ["Two hours before"], text: "But call us\n" };
  expect(await paseo.plugin.call(changeAnswerRpc, { ...target, answer: changed })).toEqual({ refused: null });
  expect(refine.messages.slice(1)).toEqual([
    {
      text: `Answers to round 1 (changed)

**How late a table can be cancelled**
Two hours before - But call us

This replaces the earlier answer. Rework what followed from it, and ask again where that opens a decision.`,
      options: expect.objectContaining({ activeTurnBehavior: "queue" }),
    },
  ]);
  expect(sentRounds()).toMatchObject([{ answers: [changed, guests] }]);
  expect(openRound()).toMatchObject({ number: 2, questions: [size] });

  await paseo.reloadPlugin();
  expect(sentRounds()).toMatchObject([{ answers: [changed, guests] }]);
});

// `$&` and its like mean something where text is replaced in a string, and braces and `<` in a template.
test("the human's words reach the agent as they were typed", async ({ paseo, refine, openRound, sentRounds }) => {
  const odd = 'Costs $& or $1\n\n{{answer}} {{…}} {{/answered}} <b> & "it"\n{{> run}}\nis bold';
  await ask(refine, size);
  await answer(paseo, refine, openRound(), [{ picks: [], text: odd }]);
  expect(refine.messages.at(-1)?.text).toBe(`Answers to round 1 (1 of 1)\n\n**The largest party**\n${odd}`);

  const target = { agentId: refine.id, roundId: sentRounds()?.[0]?.id ?? "", question: 0 };
  await paseo.plugin.call(changeAnswerRpc, { ...target, answer: { picks: ["Ten"], text: odd } });
  expect(refine.messages.at(-1)?.text).toContain(`\n\n**The largest party**\nTen - ${odd}\n\n`);
});

// What the summary shows is always what the agent was told.
test("a change that did not reach the agent changes nothing", async ({ paseo, refine, openRound, sentRounds }) => {
  await ask(refine, size);
  await answer(paseo, refine, openRound(), [{ picks: ["Ten"], text: "" }]);
  paseo.cannotSend = "The provider is switched off";
  const target = { agentId: refine.id, roundId: sentRounds()?.[0]?.id ?? "", question: 0 };
  const twelve = { picks: [], text: "Twelve" };
  expect(await paseo.plugin.call(changeAnswerRpc, { ...target, answer: twelve })).toEqual({
    refused: "The change did not reach the agent: The provider is switched off",
  });
  expect(sentRounds()).toMatchObject([{ answers: [{ picks: ["Ten"], text: "" }] }]);
});

// An open round takes its answers from the sheet, and what was left out of a sent one is asked again.
test("only an answer that was sent can be changed", async ({ paseo, refine, openRound, sentRounds }) => {
  const refused = "This answer can no longer be changed.";
  const twelve = { picks: [], text: "Twelve" };
  const change = (roundId: string | undefined, question: number) =>
    paseo.plugin.call(changeAnswerRpc, { agentId: refine.id, roundId: roundId ?? "", question, answer: twelve });
  await ask(refine, cancel, size);
  expect(await change(openRound()?.id, 1)).toEqual({ refused });
  await answer(paseo, refine, openRound(), [{ picks: ["The day before"], text: "" }, null]);
  const id = sentRounds()?.[0]?.id;
  expect(await change(id, 1)).toEqual({ refused });
  expect(await change(id, 2)).toEqual({ refused });
  expect(refine.messages).toHaveLength(1);
});

// Paseo would show it in the chat, where the human answers some questions in one way and some in another.
test("the provider's own question tool is declined for a stage agent", async ({ paseo, workspaceId, refine }) => {
  expect(await refine.askPermission({ kind: "question", name: "AskUserQuestion" })).toEqual({
    type: "deny",
    message: "Not shown to the user. Ask with `deliverer_ask` instead.",
  });
  expect(await refine.askPermission({ kind: "tool", name: "Bash" })).toBeUndefined();

  await paseo.api.workspaces.ref(workspaceId).agents.create({ title: "Own", config: { provider: "fake/large" } });
  const own = await paseo.waitForAgent("Own");
  expect(await own.askPermission({ kind: "question", name: "AskUserQuestion" })).toBeUndefined();
});

// Paseo ends the client of a call after 30 seconds, and still delivers what that has sent.
test("answers that arrived after the call had ended count as sent, and arrive once", async ({
  paseo,
  refine,
  openRound,
  sentRounds,
}) => {
  await ask(refine, size);
  const ended = Promise.reject(new Error("Plugin RPC timed out"));
  ended.catch(() => {});
  paseo.sendAnswerTakes = ended;
  expect(await answer(paseo, refine, openRound(), [{ picks: ["Ten"], text: "" }])).toEqual({ refused: null });
  expect(openRound()).toBeNull();
  expect(sentRounds()).toHaveLength(1);
  expect(refine.messages).toHaveLength(1);
});

// Paseo confirms a message that it has, and then can't open the agent for it.
test("a stage fails when Paseo holds back the answers for its agent, also after a reload", async ({
  paseo,
  workspaceId,
  refine,
  openRound,
}) => {
  await ask(refine, size);
  refine.endTurn();
  paseo.cannotOpen = true;
  expect(await answer(paseo, refine, openRound(), [{ picks: ["Ten"], text: "" }])).toEqual({ refused: null });
  const failed = {
    state: "failed",
    failure: [
      {
        title: "Its last turn failed",
        detail: "Paseo could not open this agent for its last message, and hands that on with the next one.",
      },
    ],
  };
  await expect.poll(() => firstAgent(paseo, workspaceId)).toMatchObject(failed);
  await expect.poll(() => paseo.notifications.map(({ title }) => title)).toEqual(["Refine failed"]);
  await paseo.reloadPlugin();
  expect(firstAgent(paseo, workspaceId)).toMatchObject(failed);

  await refine.hear("Go on");
  expect(firstAgent(paseo, workspaceId)?.state).toBe("running");
});

test("answers that Paseo began to hold back while the plugin was away fail the stage too", async ({
  paseo,
  workspaceId,
  refine,
  openRound,
}) => {
  await ask(refine, size);
  refine.endTurn();
  await answer(paseo, refine, openRound(), [{ picks: ["Ten"], text: "" }]);
  await paseo.reloadPlugin(() => refine.holdQueue());
  await expect.poll(() => firstAgent(paseo, workspaceId)?.state).toBe("failed");
});

// `later` is the change that is on its way beside the first one, for which `question` is changed again.
test.for([
  { what: "another answer", question: 1, bothFail: [0, 1], firstFails: [0, 9] },
  { what: "the same answer", question: 0, bothFail: [0, 1], firstFails: [9, 1] },
])(
  "when two changes are on their way, one that fails takes back only its own: $what",
  async ({ question, bothFail, firstFails }, { paseo, refine, openRound, sentRounds }) => {
    const words = (number: number) => ({ picks: [], text: `Answer ${number}` });
    await ask(refine, size, cancel);
    await answer(paseo, refine, openRound(), [words(0), words(1)]);
    const target = { agentId: refine.id, roundId: sentRounds()?.[0]?.id ?? "" };

    async function changeTwice({ secondFails, secondIsFirst = false }: Record<string, boolean>): Promise<void> {
      const releases: (() => void)[] = [];
      const send = async (at: number, number: number) => {
        const before = paseo.heldSends;
        paseo.sendTakes = new Promise((resolve) => releases.push(resolve));
        const sent = paseo.plugin.call(changeAnswerRpc, { ...target, question: at, answer: words(number) });
        await expect.poll(() => paseo.heldSends).toBe(before + 1);
        paseo.sendTakes = undefined;
        return { sent };
      };
      const first = await send(0, 8);
      const second = await send(question, 9);
      if (secondIsFirst) {
        releases[1]?.();
        expect(await second.sent).toEqual({ refused: null });
      }
      paseo.cannotSend = "The provider is switched off";
      releases[0]?.();
      expect((await first.sent).refused).toContain("switched off");
      if (!secondFails) paseo.cannotSend = undefined;
      releases[1]?.();
      expect((await second.sent).refused === null).toBe(!secondFails);
      paseo.cannotSend = undefined;
    }

    await changeTwice({ secondFails: true });
    expect(sentRounds()?.[0]?.answers).toEqual(bothFail.map(words));
    for (const secondIsFirst of [true, false]) {
      await changeTwice({ secondFails: false, secondIsFirst });
      expect(sentRounds()?.[0]?.answers).toEqual(firstFails.map(words));
    }
  },
);
