import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { View } from "react-native";
import { beforeEach, expect, test } from "vitest";
import { agentText } from "../../server/agent-texts";
import type { Answer, RoundView } from "../../shared/questions";
import { type AgentView, runSubscription } from "../../shared/run";
import { drawMessage, loadClientPart } from "./client-part";
import { toast } from "./paseo-ui";
import { noPaseo, renderInPaseo } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

// The messages that the server tests expect of the server part.
const message = `Answers to round 2 (2 of 3)

**How late a table can be cancelled**
The day before

**Who gets a reminder**
Guests - But not the waiters

Not answered yet: "The largest party". Do not assume an answer. Ask again in your next round.`;
const correction = `Answers to round 2 (changed)

**How late a table can be cancelled**
Two hours before

This replaces the earlier answer. Rework what followed from it, and ask again where that opens a decision.`;

const first: RoundView = {
  id: "round-1",
  number: 1,
  questions: [{ title: "Where a booking is made", body: "Two pages fit.", recommended: "On the menu page" }],
  answers: [{ picks: ["On the menu page"], text: "" }],
};
const second: RoundView = {
  id: "round-2",
  number: 2,
  questions: [
    {
      title: "How late a table can be cancelled",
      body: "The kitchen buys fresh food in the morning.",
      options: [{ label: "The day before" }, { label: "Two hours before" }],
      recommended: "The day before",
    },
    { title: "Who gets a reminder", body: "By mail.", recommended: "Guests" },
    { title: "The largest party", body: "The biggest table has ten seats.", recommended: "Ten" },
  ],
  answers: [
    { picks: ["The day before"], text: "" },
    { picks: ["Guests"], text: "But not the waiters" },
    { picks: [], text: "" },
  ],
};

let server: Subscriptions;
let calls: unknown[];
// Plays the server part's answer to a change.
let change: () => Promise<{ refused: string | null }>;

beforeEach(() => {
  server = new Subscriptions();
  calls = [];
  change = async () => ({ refused: null });
});

const tell = (...sentRounds: RoundView[]) => tellOf({}, ...sentRounds);

function tellOf(more: Partial<AgentView>, ...sentRounds: RoundView[]): void {
  const state = "running";
  const agent: AgentView = {
    id: "agent-1",
    name: "Refine",
    state,
    failure: [],
    startedWith: "",
    skills: triedSkills,
    created: true,
    round: null,
    sentRounds,
    children: [],
    ...more,
  };
  server.send(runSubscription, {
    run: { work: "", stages: [{ name: "Refine", state, agents: [agent] }], summary: null },
  });
}

function showMessage(): void {
  const drawn = drawMessage(loadClientPart(server), message);
  if (!drawn) throw new Error("The plugin leaves the message to Paseo");
  const answer = (method: string, input: unknown) => {
    calls.push({ method, input });
    return change();
  };
  renderInPaseo(drawn, answer, noPaseo, server);
}

const summary = async () =>
  within(await screen.findByRole("list", { name: "Answers to round 2" }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);
const press = (role: "button" | "radio", name: string | RegExp) => fireEvent.click(screen.getByRole(role, { name }));
const sendButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "Send change" });
const CHANGE = "Change: How late a table can be cancelled";

test("a summary of the questions and answers takes the message's place", async () => {
  tell(first, second);
  showMessage();
  expect(await summary()).toEqual([
    "1. How late a table can be cancelledThe day beforeChange",
    "2. Who gets a reminderGuests - But not the waitersChange",
    // The agent asks it again, so there is nothing to change.
    "3. The largest partynot answered",
  ]);
  expect(screen.queryByText(/Do not assume an answer/)).toBeNull();
});

test("an answer is changed with all that is needed to decide it", async () => {
  tell(first, second);
  showMessage();
  await summary();
  press("button", CHANGE);
  expect(screen.getByRole("dialog", { name: "How late a table can be cancelled" })).toBeTruthy();
  expect(screen.getByText("The kitchen buys fresh food in the morning.")).toBeTruthy();
  expect(screen.getByRole("radio", { name: /The day before/ }).getAttribute("aria-checked")).toBe("true");
  // Neither the old answer nor none at all is a change.
  expect(sendButton()?.disabled).toBe(true);
  press("radio", /The day before/);
  expect(sendButton()?.disabled).toBe(true);

  press("radio", "Two hours before");
  const answer: Answer = { picks: ["Two hours before"], text: "" };
  change = async () => {
    tell(first, { ...second, answers: [answer, ...second.answers.slice(1)] });
    return { refused: null };
  };
  press("button", "Send change");
  await waitFor(() => expect(sendButton()).toBeNull());
  expect(calls).toEqual([
    { method: "answers.change", input: { agentId: "agent-1", roundId: "round-2", question: 0, answer } },
  ]);
  expect((await summary())[0]).toBe("1. How late a table can be cancelledTwo hours beforeChange");
});

test("a change that was not sent leaves the answer as it was", async () => {
  tell(first, second);
  showMessage();
  await summary();
  press("button", CHANGE);
  press("radio", "Two hours before");
  press("button", "Close");
  expect((await summary())[0]).toBe("1. How late a table can be cancelledThe day beforeChange");
  expect(calls).toEqual([]);
  // The next try begins with the answer that holds.
  press("button", CHANGE);
  expect(screen.getByRole("radio", { name: "Two hours before" }).getAttribute("aria-checked")).toBe("false");
});

test("a change is sent once, and comes back with the reason when it does not reach the agent", async () => {
  tell(first, second);
  showMessage();
  await summary();
  press("button", CHANGE);
  press("radio", "Two hours before");
  let answerNow = () => {};
  const held = new Promise<void>((resolve) => (answerNow = resolve));
  change = () => held.then(() => ({ refused: "The change did not reach the agent: The provider is switched off" }));
  press("button", "Send change");
  expect(sendButton()?.disabled).toBe(true);
  // Closed now, the dialog comes back to say what became of the change. Until then there is no second one.
  press("button", "Close");
  expect(sendButton()).toBeNull();
  press("button", CHANGE);
  expect(sendButton()).toBeNull();
  await act(async () => answerNow());
  expect((await screen.findByRole("alert")).textContent).toContain("The provider is switched off");
  expect(screen.getByRole("radio", { name: "Two hours before" }).getAttribute("aria-checked")).toBe("true");

  change = async () => ({ refused: null });
  press("button", "Send change");
  await waitFor(() => expect(sendButton()).toBeNull());
  expect(screen.queryByRole("alert")).toBeNull();
});

// Paseo keeps a tab that the human has left, and closes the dialog there as soon as it opens again.
test("a refused change is said also after the human has gone to another tab", async () => {
  toast.error.mockClear();
  tell(first, second);
  showMessage();
  await summary();
  press("button", CHANGE);
  press("radio", "Two hours before");
  let answerNow = () => {};
  const held = new Promise<void>((resolve) => (answerNow = resolve));
  change = () => held.then(() => ({ refused: "This answer can no longer be changed." }));
  press("button", "Send change");
  press("button", "Close");
  await act(async () => answerNow());
  expect(toast.error).toHaveBeenCalledExactlyOnceWith("This answer can no longer be changed.");

  // One that stayed open says it itself.
  press("button", "Send change");
  await screen.findByRole("alert");
  expect(toast.error).toHaveBeenCalledTimes(1);
});

test("a dialog that was closed stays closed once the change is accepted, whatever was typed last", async () => {
  tell(first, second);
  showMessage();
  await summary();
  const start = () => {
    press("button", CHANGE);
    press("radio", "Two hours before");
    let answerNow = () => {};
    const held = new Promise<void>((resolve) => (answerNow = resolve));
    change = () => held.then(() => ({ refused: null }));
    press("button", "Send change");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "At the latest" } });
    return () => act(async () => answerNow());
  };
  const closed = start();
  press("button", "Close");
  await closed();
  expect(screen.queryByRole("dialog")).toBeNull();

  // One that is still open keeps it as the next change.
  await start()();
  expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("At the latest");
});

test("a refused change is said also after the human has left the chat", async () => {
  toast.error.mockClear();
  tell(first, second);
  showMessage();
  await summary();
  press("button", CHANGE);
  press("radio", "Two hours before");
  let answerNow = () => {};
  const held = new Promise<void>((resolve) => (answerNow = resolve));
  change = () => held.then(() => ({ refused: "This answer can no longer be changed." }));
  press("button", "Send change");
  press("button", "Close");
  cleanup();
  await act(async () => answerNow());
  expect(toast.error).toHaveBeenCalledExactlyOnceWith("This answer can no longer be changed.");
});

// The chat outlives the run's file, for example when a newer version of the plugin has written it.
test.for<{ how: string; view: Partial<AgentView> }>([
  { how: "was replaced", view: { dismissed: true, replaced: true } },
  { how: "has its result set by hand", view: { dismissed: true, setByHand: true } },
  { how: "was stopped with the whole map", view: { dismissed: true } },
])("answers can't be changed any more once their agent $how", async ({ view }) => {
  tellOf(view, first, second);
  showMessage();
  expect(await summary()).toEqual([
    "1. How late a table can be cancelledThe day before",
    "2. Who gets a reminderGuests - But not the waiters",
    "3. The largest partynot answered",
  ]);
});

// Each would be sent the whole run after every letter of an answer.
test("all cards of a workspace share one subscription, and end it with the last one", async () => {
  tell(first, second);
  const client = loadClientPart(server);
  const drawn = [message, message].map((text, index) => <View key={index}>{drawMessage(client, text)}</View>);
  const page = renderInPaseo(drawn, () => Promise.reject(new Error("The cards make no calls")), noPaseo, server);
  expect(await screen.findAllByRole("list", { name: "Answers to round 2" })).toHaveLength(2);
  expect(server.inputs(runSubscription)).toEqual([{ workspaceId: "workspace-1" }]);

  tell(first, { ...second, answers: second.answers.with(0, { picks: ["Two hours before"], text: "" }) });
  expect(screen.getAllByText("Two hours before")).toHaveLength(2);
  page.unmount();
  expect(server.inputs(runSubscription)).toEqual([]);
});

test("the message is shown as it is when the run doesn't have the round", async () => {
  tell(first);
  showMessage();
  expect((await screen.findByText(/Do not assume an answer/)).textContent).toBe(message);
});

test("the message is shown as it is when the run can't be loaded", async () => {
  showMessage();
  await waitFor(() => expect(server.inputs(runSubscription)).toHaveLength(1));
  server.fail(runSubscription, "The disk is full");
  expect(screen.getByText(/Do not assume an answer/).textContent).toBe(message);
});

// The transformer sees every message of every chat on the host. A change shows as what it is: a message of its own.
test("leaves every other message to Paseo", () => {
  const client = loadClientPart();
  expect(drawMessage(client, correction)).toBeNull();
  expect(drawMessage(client, "Answers to round 2 (2 of 3) are missing")).toBeNull();
  expect(drawMessage(client, `What does this mean?\n\n${message}`)).toBeNull();
});

// Its wording changes in `agent-texts`, where nothing says what the client part looks for.
test("recognises the answers as the agent text puts them, and no change", () => {
  const client = loadClientPart();
  const [question, answer] = ["How late a table can be cancelled", "The day before"];
  const answers = agentText("messages/answers", {
    round: 2,
    answeredCount: 1,
    all: 1,
    answered: [{ question, answer }],
    missing: null,
    wasStopped: false,
  });
  expect(drawMessage(client, answers)).not.toBeNull();
  const change = agentText("messages/changed-answer", { round: 2, question, answer, hasHandedOn: false });
  expect(drawMessage(client, change)).toBeNull();
});
