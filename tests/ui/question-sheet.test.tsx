import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test } from "vitest";
import { type Answer, isSameAnswer, type Question, type RoundView } from "../../shared/questions";
import { type AgentView, runSubscription, type StageView } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { toast } from "./paseo-ui";
import { messageBox, noPaseo, panelProps, renderInPaseo } from "./render";
import { freeBelow, giveHeight, isShown, MadeUpKeyboard, makeScrollable, placeRunTab } from "./screen";
import { Subscriptions, triedSkills } from "./subscriptions";

const nothing: Answer = { picks: [], text: "" };
const questions: Question[] = [
  {
    title: "How late a table can be cancelled",
    body: "The kitchen buys fresh food **in the morning**.",
    options: [{ label: "The day before" }, { label: "Two hours before", detail: "Some food is wasted" }],
    recommended: "The day before",
    why: "Nothing is bought by then.",
  },
  {
    title: "Who gets a reminder",
    body: "By mail, a day ahead.",
    options: [{ label: "Guests" }, { label: "The kitchen" }, { label: "Nobody" }],
    multiple: true,
    recommended: "Guests",
  },
  { title: "The largest party", body: "The biggest table has ten seats.", recommended: "Ten" },
];

// Plays the server part for one agent's round: it keeps what is saved, and tells the tab after every change.
class Server {
  readonly subscriptions = new Subscriptions();
  round: RoundView | null = null;
  sent: Answer[] | undefined;
  calls = 0;
  // Why it does nothing at the moment, or a call that it doesn't answer yet.
  refused: string | null = null;
  // Whether it saves, and the connection is lost before its reply.
  loseReply = false;
  hold: Promise<void> | undefined;
  // What it does instead of sending the answers.
  whenSent: (() => { refused: string }) | undefined;

  ask(id: string, asked = questions, answers = asked.map(() => nothing)): void {
    this.show({ id, number: 1, questions: asked, answers });
  }

  show(round: RoundView | null): void {
    this.round = round;
    const refine: AgentView = {
      id: "agent-1",
      name: "Refine",
      startedWith: "Visitors book a table",
      skills: triedSkills,
      created: true,
      state: round ? "waiting" : "running",
      failure: [],
      round,
      sentRounds: [],
      children: [],
    };
    const later = (["Spec", "Trim", "Tickets", "Implement", "Settle", "PR"] as const).map((name) => ({
      name,
      state: "not started" as const,
      agents: [],
    }));
    const stages: StageView[] = [{ name: "Refine", state: refine.state, agents: [refine] }, ...later];
    this.subscriptions.send(runSubscription, { run: { work: "Visitors book a table", stages, summary: null } });
  }

  readonly answer = async (method: string, input: unknown): Promise<unknown> => {
    this.calls += 1;
    await this.hold;
    const { agentId, roundId, answers, madeOn } = input as {
      agentId: string;
      roundId: string;
      answers: (Answer | null)[];
      madeOn: (Answer | null)[];
    };
    const { round, refused } = this;
    if (refused !== null) return { refused };
    if (agentId !== "agent-1" || roundId !== round?.id) throw new Error("Not the open round");
    if (method === "answers.save") {
      const isOvertaken = (old: Answer, index: number) => madeOn[index] && !isSameAnswer(old, madeOn[index]);
      const overtakenBy = round.answers.map((old, index) => (isOvertaken(old, index) ? old : null));
      this.show({
        ...round,
        answers: round.answers.map((old, index) => (overtakenBy[index] ? old : (answers[index] ?? old))),
      });
      if (this.loseReply) throw new Error("Connection lost");
      return { refused: null, overtakenBy };
    } else if (method === "answers.send") {
      if (this.whenSent) return this.whenSent();
      this.sent = round.answers;
      this.show(null);
    } else throw new Error(`No answer for ${method}`);
    return { refused: null };
  };
}

let server: Server;

beforeEach(() => {
  server = new Server();
});

async function openRunTab(round = server.round, compact = false) {
  server.show(round);
  const RunTab = loadClientPart(server.subscriptions).panels.get("run")
    ?.Component as ComponentType<PluginWorkspacePanelProps>;
  renderInPaseo(
    <RunTab {...panelProps} layout={{ ...panelProps.layout, compact }} />,
    server.answer,
    noPaseo,
    server.subscriptions,
  );
  await screen.findByLabelText("Chat of agent-1");
}

const press = (role: "button" | "radio" | "checkbox" | "tab", name: string | RegExp) =>
  fireEvent.click(screen.getByRole(role, { name }));
const type = (text: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
const saved = (...answers: Answer[]) => waitFor(() => expect(server.round?.answers).toEqual(answers));
const items = (name: string, role: "list" | "group" = "list") =>
  within(screen.getByRole(role, { name }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);
const review = () => items("Your answers");

test("a question takes the message box's place, with all that is needed to decide it", async () => {
  server.ask("round-1");
  await openRunTab();
  expect(messageBox()).toBeUndefined();
  expect(screen.getByText("1 of 3: How late a table can be cancelled")).toBeTruthy();
  expect(screen.getByText("The kitchen buys fresh food **in the morning**.")).toBeTruthy();
  const [recommended, other] = screen.getAllByRole("radio");
  expect(recommended?.textContent).toBe("The day before RecommendedWhy: Nothing is bought by then.");
  expect(other?.textContent).toBe("Two hours beforeSome food is wasted");
  expect(screen.queryByText("Who gets a reminder")).toBeNull();
});

// Only the options that exclude each other take the place of what was chosen before.
test("one option or several can be chosen, as the question allows", async () => {
  server.ask("round-1");
  await openRunTab();
  press("radio", /The day before/);
  press("radio", /Two hours before/);
  await saved({ picks: ["Two hours before"], text: "" }, nothing, nothing);
  expect(screen.getByRole("radio", { name: /Two hours before/ }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("radio", { name: /The day before/ }).getAttribute("aria-checked")).toBe("false");

  press("button", "Next");
  press("checkbox", /Guests/);
  press("checkbox", "The kitchen");
  press("checkbox", "Nobody");
  press("checkbox", "Nobody");
  await saved({ picks: ["Two hours before"], text: "" }, { picks: ["Guests", "The kitchen"], text: "" }, nothing);
});

test("own words are an answer, or a remark on what was chosen", async () => {
  server.ask("round-1");
  await openRunTab();
  expect(screen.getByPlaceholderText("Or answer in your own words")).toBeTruthy();
  type("Until noon");
  await saved({ picks: [], text: "Until noon" }, nothing, nothing);
  press("radio", /The day before/);
  expect(screen.getByPlaceholderText("Add a remark")).toBeTruthy();
  await saved({ picks: ["The day before"], text: "Until noon" }, nothing, nothing);
});

// What the agent recommends is one press away, whether or not it offers it as an option.
test("a recommendation that is no option can be chosen too", async () => {
  server.ask("round-1", [
    { title: "Who gets a reminder", body: "By mail.", options: [{ label: "Guests" }], recommended: "Guests and cooks" },
    { title: "The largest party", body: "Ten seats.", recommended: "Ten", why: "It fits." },
  ]);
  await openRunTab();
  const labels = () => screen.getAllByRole("radio").map(({ textContent }) => textContent);
  expect(labels()).toEqual(["Guests and cooks Recommended", "Guests"]);
  press("button", "Next");
  expect(labels()).toEqual(["Ten RecommendedWhy: It fits."]);
  press("radio", /Ten/);
  await saved(nothing, { picks: ["Ten"], text: "" });
});

test("the round ends in a review, where one press agrees with the rest", async () => {
  server.ask("round-1");
  await openRunTab();
  press("radio", /Two hours before/);
  press("button", "Next");
  press("button", "Back");
  press("button", "Next");
  press("button", "Next");
  press("button", "Review");
  expect(review()).toEqual([
    "1. How late a table can be cancelled: Two hours before",
    "2. Who gets a reminder: not answered",
    "3. The largest party: not answered",
  ]);

  press("button", "Agree with the rest");
  expect(review().slice(1)).toEqual(["2. Who gets a reminder: Guests", "3. The largest party: Ten"]);
  expect(screen.queryByRole("button", { name: "Agree with the rest" })).toBeNull();

  press("button", "Send answers");
  await waitFor(() => expect(messageBox()).toBeTruthy());
  expect(server.sent).toEqual([
    { picks: ["Two hours before"], text: "" },
    { picks: ["Guests"], text: "" },
    { picks: ["Ten"], text: "" },
  ]);
});

// The review is one press away from every question.
test("a part of the answers can be sent at any time, but not none", async () => {
  server.ask("round-1");
  await openRunTab();
  press("tab", "Review");
  expect((screen.getByRole("button", { name: "Send 0 of 3" }) as HTMLButtonElement).disabled).toBe(true);
  press("tab", "Question 2: Who gets a reminder");
  press("checkbox", "Nobody");
  press("tab", "Review");
  press("button", "Send 1 of 3");
  await waitFor(() => expect(server.sent).toEqual([nothing, { picks: ["Nobody"], text: "" }, nothing]));
});

test("answers that were given on another device are there, and the sheet opens at what is left", async () => {
  server.ask("round-1", questions, [{ picks: ["The day before"], text: "" }, nothing, nothing]);
  await openRunTab();
  expect(screen.getByText("2 of 3: Who gets a reminder")).toBeTruthy();
  press("tab", "Question 1: How late a table can be cancelled");
  expect(screen.getByRole("radio", { name: /The day before/ }).getAttribute("aria-checked")).toBe("true");

  // The other device goes on while this one shows the question.
  server.ask("round-1", questions, [{ picks: ["Two hours before"], text: "" }, nothing, nothing]);
  expect(screen.getByRole("radio", { name: /Two hours before/ }).getAttribute("aria-checked")).toBe("true");
});

test("Chat brings the message box back, and the questions stay within reach", async () => {
  server.ask("round-1");
  await openRunTab();
  press("tab", "Question 2: Who gets a reminder");
  press("button", "Chat");
  expect(messageBox()).toBe("Full message box: Message Refine");
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();

  press("button", "Back to the questions");
  expect(messageBox()).toBeUndefined();
  expect(screen.getByText("2 of 3: Who gets a reminder")).toBeTruthy();

  // The agent settles something that the human wrote, and asks again what is left.
  press("button", "Chat");
  server.ask("round-2", questions.slice(2));
  expect(messageBox()).toBeUndefined();
  expect(screen.getByText("1 of 1: The largest party")).toBeTruthy();
  server.show(null);
  expect(messageBox()).toBe("Full message box: Message Refine");
  expect(screen.queryByRole("button", { name: "Back to the questions" })).toBeNull();
});

// The answer to an earlier save arrives after more was typed, and two saves at once could arrive in the wrong order.
test("typing goes on while an answer is saved", async () => {
  server.ask("round-1");
  await openRunTab();
  let answerNow = () => {};
  server.hold = new Promise((resolve) => (answerNow = resolve));
  type("Until");
  type("Until noon");
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Until noon");
  press("tab", "Review");
  press("button", "Send 1 of 3");
  expect(server.calls).toBe(1);
  answerNow();
  await waitFor(() => expect(server.sent).toEqual([{ picks: [], text: "Until noon" }, nothing, nothing]));
});

test("an answer that could not be saved or sent stays, with the reason", async () => {
  server.ask("round-1");
  await openRunTab();
  server.refused = "The disk is full";
  type("Until noon");
  expect((await screen.findByRole("alert")).textContent).toBe("Your answers are not saved: The disk is full");
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Until noon");

  // The next try takes it along.
  press("tab", "Review");
  server.refused = null;
  press("button", "Send 1 of 3");
  await waitFor(() => expect(server.sent).toEqual([{ picks: [], text: "Until noon" }, nothing, nothing]));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("an answer that could not be saved is saved once the page is connected again", async () => {
  server.ask("round-1");
  await openRunTab();
  server.refused = "Paseo is not reachable";
  type("Until noon");
  await screen.findByRole("alert");

  server.refused = null;
  server.subscriptions.reconnect();
  await saved({ picks: [], text: "Until noon" }, nothing, nothing);
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

  // With nothing left to save, a later one asks for nothing.
  const { calls } = server;
  server.subscriptions.reconnect();
  expect(server.calls).toBe(calls);
});

// Paseo then says that the page is connected only once it has the connection back.
test("an answer in a chat that was opened without a connection is saved once the page has one", async () => {
  await openRunTab(null);
  server.subscriptions.loseConnection();
  server.ask("round-1");
  server.refused = "Connection lost";
  type("Until noon");
  await screen.findByRole("alert");

  server.refused = null;
  server.subscriptions.reconnect();
  await saved({ picks: [], text: "Until noon" }, nothing, nothing);
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("an answer from another device since stays, and what was typed here meanwhile is named", async () => {
  server.ask("round-1");
  await openRunTab();
  server.refused = "Connection lost";
  press("tab", "Review");
  press("button", "Agree with the rest");
  press("tab", "Question 1: How late a table can be cancelled");
  type("Until noo");
  await screen.findByRole("alert");

  // The other device, of which this page hears nothing until it is connected again.
  const other = { picks: ["Two hours before"], text: "" };
  server.round = { ...server.round!, answers: [other, nothing, nothing] };
  server.refused = null;
  server.subscriptions.reconnect();
  await saved(other, { picks: ["Guests"], text: "" }, { picks: ["Ten"], text: "" });
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Not saved, because another answer was given elsewhere meanwhile: How late a table can be cancelled (here: The day before - Until noo)",
  );
  expect(screen.getByRole("radio", { name: /Two hours before/ }).getAttribute("aria-checked")).toBe("true");
});

test("Send sends nothing while the human hasn't seen that another answer took the place of theirs", async () => {
  server.ask("round-1", questions.slice(2));
  await openRunTab();
  server.refused = "Connection lost";
  type("Eleven");
  await screen.findByRole("alert");
  press("tab", "Review");

  server.refused = null;
  server.round = { ...server.round!, answers: [{ picks: ["Ten"], text: "" }] };
  press("button", "Send answers");
  await waitFor(() => expect(review()).toEqual(["1. The largest party: Ten"]));
  expect(server.sent).toBeUndefined();
  press("button", "Send answers");
  await waitFor(() => expect(server.sent).toEqual([{ picks: ["Ten"], text: "" }]));
});

// The stored answer is then an earlier one of this page, and no other device's.
test("typing goes on over a save whose reply was lost", async () => {
  server.ask("round-1");
  await openRunTab();
  server.loseReply = true;
  type("Until");
  await screen.findByRole("alert");
  expect(server.round?.answers[0]).toEqual({ picks: [], text: "Until" });
  server.loseReply = false;
  server.refused = "Connection lost";
  type("Until noon");
  await waitFor(() => expect(server.calls).toBe(2));

  server.refused = null;
  server.subscriptions.reconnect();
  await saved({ picks: [], text: "Until noon" }, nothing, nothing);
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("answers that did not reach the agent are said also after the human has left its chat", async () => {
  toast.error.mockClear();
  server.ask("round-1", questions.slice(2), [{ picks: ["Ten"], text: "" }]);
  await openRunTab();
  let answerNow = () => {};
  server.hold = new Promise((resolve) => (answerNow = resolve));
  server.whenSent = () => ({ refused: "The answers did not reach the agent: The provider is switched off" });
  press("button", "Send answers");
  cleanup();
  await act(async () => answerNow());
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    "Refine: The answers did not reach the agent: The provider is switched off",
  );
});

test("Space picks an answer and opens a question, as a press does", async () => {
  server.ask("round-1");
  await openRunTab();
  const space = (element: HTMLElement) => fireEvent.keyDown(element, { key: " " });
  const option = () => screen.getByRole("radio", { name: /Two hours before/ });
  // False, because the page would scroll otherwise.
  expect(space(option())).toBe(false);
  expect(option().getAttribute("aria-checked")).toBe("true");
  // A key that is held down.
  fireEvent.keyDown(option(), { key: " ", repeat: true });
  expect(option().getAttribute("aria-checked")).toBe("true");
  space(screen.getByRole("tab", { name: "Question 2: Who gets a reminder" }));
  expect(screen.getByText("2 of 3: Who gets a reminder")).toBeTruthy();
  space(screen.getByRole("checkbox", { name: "Nobody" }));
  await saved({ picks: ["Two hours before"], text: "" }, { picks: ["Nobody"], text: "" }, nothing);
});

// The round is closed for a moment then, and opens again with its answers.
test("a round that did not reach the agent comes back with the reason", async () => {
  const answers = [{ picks: ["Ten"], text: "" }];
  server.ask("round-1", questions.slice(2), answers);
  const { round } = server;
  await openRunTab();
  server.whenSent = () => {
    server.show(null);
    server.show(round);
    return { refused: "The answers did not reach the agent: The provider is switched off" };
  };
  press("button", "Send answers");
  expect((await screen.findByRole("alert")).textContent).toContain("The provider is switched off");
  expect(review()).toEqual(["1. The largest party: Ten"]);
  expect((screen.getByRole("button", { name: "Send answers" }) as HTMLButtonElement).disabled).toBe(false);
});

test("the run outline shows how many questions are open", async () => {
  server.ask("round-1");
  await openRunTab();
  expect(items("Run outline", "group")[0]).toMatch(/^Refine3 questions/);
  server.ask("round-2", questions.slice(2));
  expect(items("Run outline", "group")[0]).toMatch(/^Refine1 question(?!s)/);
  server.show(null);
  expect(items("Run outline", "group")[0]).toMatch(/^Refinerunning/);
});

const sheet = () => screen.getByRole("tablist", { hidden: true }).parentElement!.parentElement!;
const chat = () => screen.getByLabelText("Chat of agent-1");
const field = () => screen.getByRole("textbox") as HTMLTextAreaElement;

function makeUpScreen() {
  const keyboard = new MadeUpKeyboard();
  // Above the screen's end, as with a bar of the system below the Run tab.
  placeRunTab({ bottom: 780 });
  return keyboard;
}

async function askOnPhone() {
  const keyboard = makeUpScreen();
  server.ask("round-1");
  await openRunTab(server.round, true);
  return keyboard;
}

test("the sheet sits right above the keyboard, in the chat's room", async () => {
  const keyboard = await askOnPhone();
  expect(freeBelow(sheet())).toBe(0);
  expect(getComputedStyle(sheet()).maxHeight).toBe("75%");
  expect(isShown(chat())).toBe(true);

  await keyboard.open(300);
  expect(freeBelow(sheet())).toBe(280);
  expect(getComputedStyle(sheet()).maxHeight).toBe("none");
  expect(isShown(chat())).toBe(false);
  expect(screen.getByRole("button", { name: "Back to the run" })).toBeTruthy();
});

// As with emojis, and with a bar that is higher than what is left of the keyboard.
test("the room below the sheet follows the keyboard's height", async () => {
  const keyboard = await askOnPhone();
  await keyboard.open(300);
  await keyboard.open(420);
  expect(freeBelow(sheet())).toBe(400);
  await keyboard.open(200);
  expect(freeBelow(sheet())).toBe(180);

  await keyboard.open(20);
  expect(freeBelow(sheet())).toBe(0);
  expect(getComputedStyle(sheet()).maxHeight).toBe("75%");
  expect(isShown(chat())).toBe(true);
});

test("the room below the sheet follows the Run tab to another place on the screen", async () => {
  const keyboard = await askOnPhone();
  await keyboard.open(300);
  await keyboard.close();
  placeRunTab({ bottom: 700 });
  await keyboard.open(300);
  expect(freeBelow(sheet())).toBe(200);
});

test("opening and closing the keyboard keeps the question, the answer and the field with its focus", async () => {
  const keyboard = await askOnPhone();
  press("button", "Next");
  press("checkbox", "The kitchen");
  const before = field();
  before.focus();
  type("Also the");

  await keyboard.open(300);
  expect(field()).toBe(before);
  expect(document.activeElement).toBe(before);
  type("Also the waiters");
  await keyboard.close();
  expect(field()).toBe(before);
  expect(document.activeElement).toBe(before);
  expect(before.value).toBe("Also the waiters");
  expect(screen.getByText("2 of 3: Who gets a reminder")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "The kitchen" }).getAttribute("aria-checked")).toBe("true");
  expect(freeBelow(sheet())).toBe(0);
  expect(getComputedStyle(sheet()).maxHeight).toBe("75%");
  expect(isShown(chat())).toBe(true);
});

test("the sheet is lifted in the wide layout too, beside the run outline", async () => {
  const keyboard = makeUpScreen();
  server.ask("round-1");
  await openRunTab();
  expect(getComputedStyle(sheet()).maxHeight).toBe("60%");
  const outline = screen.getByRole("group", { name: "Run outline" });
  const belowOutline = freeBelow(outline);

  await keyboard.open(300);
  expect(freeBelow(sheet())).toBe(280);
  expect(getComputedStyle(sheet()).maxHeight).toBe("none");
  expect(isShown(chat())).toBe(false);
  expect(isShown(outline)).toBe(true);
  expect(freeBelow(outline)).toBe(belowOutline);

  await keyboard.close();
  expect(freeBelow(sheet())).toBe(0);
  expect(getComputedStyle(sheet()).maxHeight).toBe("60%");
  expect(isShown(chat())).toBe(true);
});

test("a problem with saving shows in the lifted sheet", async () => {
  const keyboard = await askOnPhone();
  await keyboard.open(300);
  server.refused = "The disk is full";
  type("Until noon");
  const problem = await screen.findByRole("alert");
  expect(problem.textContent).toBe("Your answers are not saved: The disk is full");
  expect(sheet().contains(problem)).toBe(true);
  expect(freeBelow(sheet())).toBe(280);
});

// Paseo lifts its message box, and would do so on top of what the plugin leaves free.
test("with the keyboard open, only the sheet is lifted, and as soon as it is back", async () => {
  const keyboard = await askOnPhone();
  await keyboard.open(300);
  press("button", "Chat");
  expect(isShown(chat())).toBe(true);
  expect(freeBelow(chat())).toBe(0);

  press("button", "Back to the questions");
  expect(freeBelow(sheet())).toBe(280);
  expect(isShown(chat())).toBe(false);

  press("button", "Chat");
  server.ask("round-2", questions.slice(2));
  expect(screen.getByText("1 of 1: The largest party")).toBeTruthy();
  expect(freeBelow(sheet())).toBe(280);
  expect(isShown(chat())).toBe(false);
});

// No event tells of it then.
test("a chat that opens under an open keyboard has its sheet lifted", async () => {
  const keyboard = makeUpScreen();
  await keyboard.open(300);
  server.ask("round-1");
  await openRunTab(server.round, true);
  await waitFor(() => expect(freeBelow(sheet())).toBe(280));
  expect(isShown(chat())).toBe(false);
});

// What scrolls in the sheet. The text field is at its end, so scrolled down to 900 it is in view.
function scrollingPart() {
  const part = sheet().children[1] as HTMLElement;
  makeScrollable(part, 900);
  return part;
}

function putCursorAt(place: number) {
  field().setSelectionRange(place, place);
  fireEvent.select(field());
}

async function openForTheField() {
  const keyboard = await askOnPhone();
  const part = scrollingPart();
  act(() => field().focus());
  await keyboard.open(300);
  return { keyboard, part };
}

test("the text field is scrolled into view when the keyboard opens for it, and when that changes its height", async () => {
  const { keyboard, part } = await openForTheField();
  expect(part.scrollTop).toBe(900);
  part.scrollTop = 100;
  await keyboard.open(420);
  expect(part.scrollTop).toBe(900);
});

test("the text field is scrolled into view when it grows, and not at every letter", async () => {
  const { part } = await openForTheField();
  await giveHeight(field(), 44);
  part.scrollTop = 100;
  type("In the");
  await giveHeight(field(), 44);
  expect(part.scrollTop).toBe(100);
  type("In the morning, before the sun gets to the beds");
  await giveHeight(field(), 62);
  expect(part.scrollTop).toBe(900);

  // A line less.
  part.scrollTop = 100;
  type("In the");
  await giveHeight(field(), 44);
  expect(part.scrollTop).toBe(100);
});

test("a text higher than the sheet is scrolled to its end only while the human types there", async () => {
  const { part } = await openForTheField();
  await giveHeight(part, 280);
  part.scrollTop = 100;
  type("A long answer");
  putCursorAt(13);
  await giveHeight(field(), 400);
  expect(part.scrollTop).toBe(900);

  part.scrollTop = 500;
  type("A very long answer");
  putCursorAt(7);
  await giveHeight(field(), 418);
  expect(part.scrollTop).toBe(500);
});

test("a keyboard that is not there for the text field leaves the sheet where it is scrolled to", async () => {
  const keyboard = await askOnPhone();
  const part = scrollingPart();
  await keyboard.open(300);
  expect(part.scrollTop).toBe(0);
});

test("the next question's text field does not take the focus by itself", async () => {
  await openForTheField();
  press("button", "Next");
  expect(screen.getByText("2 of 3: Who gets a reminder")).toBeTruthy();
  expect(document.activeElement).toBe(document.body);
});

// The only taps with which react-native-web shows whether the sheet's scroll view leaves taps to what is in it: on an
// empty place, while it still scrolls. On a phone, a tap on an empty place closes the keyboard either way.
function tapWhileItScrolls(part: HTMLElement) {
  const touch = { identifier: 1, target: part, clientX: 10, clientY: 10, pageX: 10, pageY: 10 };
  fireEvent.scroll(part);
  fireEvent.touchStart(part, { touches: [touch], changedTouches: [touch] });
  fireEvent.scroll(part);
  fireEvent.touchEnd(part, { touches: [], changedTouches: [touch] });
}

// As with Android's floating one, whose height is zero less the system's bar.
test("a keyboard that covers nothing has the sheet let taps through, and doesn't lift it", async () => {
  const keyboard = await askOnPhone();
  const part = scrollingPart();
  act(() => field().focus());
  await keyboard.open(-20);
  tapWhileItScrolls(part);
  expect(document.activeElement).toBe(field());
  expect(freeBelow(sheet())).toBe(0);
  expect(getComputedStyle(sheet()).maxHeight).toBe("75%");
  expect(isShown(chat())).toBe(true);
  expect(part.scrollTop).toBe(0);
});

test("once the keyboard has closed, the sheet no longer has the setting that lets taps through", async () => {
  const keyboard = await askOnPhone();
  const part = scrollingPart();
  await keyboard.open(-20);
  await keyboard.close();
  act(() => field().focus());
  tapWhileItScrolls(part);
  expect(document.activeElement).toBe(document.body);
});
