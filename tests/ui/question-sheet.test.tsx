import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test } from "vitest";
import type { Answer, Question, RoundView } from "../../shared/questions";
import { type AgentView, runSubscription } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { noPaseo, panelProps, renderInPaseo } from "./render";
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
    const later = ["Spec", "Trim", "Tickets", "Implement", "Settle", "PR"].map((name) => ({
      name,
      state: "not started" as const,
      agents: [],
    }));
    const stages = [{ name: "Refine", state: refine.state, agents: [refine] }, ...later];
    this.subscriptions.send(runSubscription, { run: { work: "Visitors book a table", stages, summary: null } });
  }

  readonly answer = async (method: string, input: unknown): Promise<unknown> => {
    this.calls += 1;
    await this.hold;
    const { agentId, roundId, answers } = input as { agentId: string; roundId: string; answers: (Answer | null)[] };
    const { round, refused } = this;
    if (refused !== null) return { refused };
    if (agentId !== "agent-1" || roundId !== round?.id) throw new Error("Not the open round");
    if (method === "answers.save") {
      this.show({ ...round, answers: round.answers.map((old, index) => answers[index] ?? old) });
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

async function openRunTab() {
  const RunTab = loadClientPart(server.subscriptions).panels.get("run")
    ?.Component as ComponentType<PluginWorkspacePanelProps>;
  renderInPaseo(<RunTab {...panelProps} />, server.answer, noPaseo, server.subscriptions);
  await screen.findByLabelText("Chat of agent-1");
}

const press = (role: "button" | "radio" | "checkbox" | "tab", name: string | RegExp) =>
  fireEvent.click(screen.getByRole(role, { name }));
const type = (text: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
const saved = (...answers: Answer[]) => waitFor(() => expect(server.round?.answers).toEqual(answers));
const items = (list: string) =>
  within(screen.getByRole("list", { name: list }))
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);
const review = () => items("Your answers");
const messageBox = () => screen.queryByPlaceholderText("Message Refine");

test("a question takes the message box's place, with all that is needed to decide it", async () => {
  server.ask("round-1");
  await openRunTab();
  expect(messageBox()).toBeNull();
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
  expect(messageBox()).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Next" })).toBeNull();

  press("button", "Back to the questions");
  expect(messageBox()).toBeNull();
  expect(screen.getByText("2 of 3: Who gets a reminder")).toBeTruthy();

  // The agent settles something that the human wrote, and asks again what is left.
  press("button", "Chat");
  server.ask("round-2", questions.slice(2));
  expect(messageBox()).toBeNull();
  expect(screen.getByText("1 of 1: The largest party")).toBeTruthy();
  server.show(null);
  expect(messageBox()).toBeTruthy();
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
  expect(items("Run outline")[0]).toMatch(/^Refine3 questions/);
  server.ask("round-2", questions.slice(2));
  expect(items("Run outline")[0]).toMatch(/^Refine1 question(?!s)/);
  server.show(null);
  expect(items("Run outline")[0]).toMatch(/^Refinerunning/);
});
