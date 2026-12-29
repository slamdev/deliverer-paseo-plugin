import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { type AgentView, runSubscription } from "../../shared/run";
import { drawMessage, loadClientPart } from "./client-part";
import { noPaseo, renderInPaseo } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

// What the server tests hold of the server part's first prompts: all but the skill.
const storedPrompt = (stage: string) =>
  readFileSync(path.join(import.meta.dirname, `../server/prompts/${stage}.txt`), "utf8");
const prompt = `Wayfinding is about finding the way\n\n---\n\n${storedPrompt("refine")}`;
const work = "Visitors leave their address to get the newsletter";

let client: ReturnType<typeof loadClientPart>;
let server: Subscriptions;

beforeEach(() => {
  server = new Subscriptions();
  client = loadClientPart(server);
});

// Returns `false` when the plugin leaves the message to Paseo.
function showMessage(text: string): boolean {
  const drawn = drawMessage(client, text);
  if (drawn) renderInPaseo(drawn, () => Promise.reject(new Error("The card makes no calls")), noPaseo, server);
  return drawn !== null;
}

test("folds the first prompt into a card with the stage and the typed work", async () => {
  const state = "running";
  const agent: AgentView = {
    id: "agent-1",
    name: "Refine",
    state,
    failure: [],
    startedWith: work,
    skills: triedSkills,
    created: true,
    round: null,
    sentRounds: [],
    children: [],
  };
  server.send(runSubscription, { run: { work, stages: [{ name: "Refine", state, agents: [agent] }], summary: null } });
  expect(showMessage(prompt)).toBe(true);
  expect(await screen.findByText("Refine started with")).toBeTruthy();
  expect(screen.getByText(work)).toBeTruthy();
  expect(screen.queryByText(/You are one stage/)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Show the full prompt" }));
  expect(screen.getByText(/You are one stage/).textContent).toBe(prompt);
  fireEvent.click(screen.getByRole("button", { name: "Hide the full prompt" }));
  expect(screen.queryByText(/You are one stage/)).toBeNull();
});

// The chat outlives the run's file, for example when a newer version of the plugin has written it.
test("still folds the prompt when the run doesn't know the agent", async () => {
  server.send(runSubscription, { run: null });
  expect(showMessage(prompt)).toBe(true);
  expect(await screen.findByText("This agent started with")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show the full prompt" })).toBeTruthy();
});

// Nothing stands above its handoff suffix then.
test("folds the first prompt of a stage without a skill", async () => {
  server.send(runSubscription, { run: null });
  expect(showMessage(storedPrompt("review"))).toBe(true);
  expect(await screen.findByText("This agent started with")).toBeTruthy();
});

// The transformer sees every message of every chat on the host.
test("leaves every other message to Paseo", () => {
  expect(showMessage("Fix the login")).toBe(false);
  expect(showMessage("# This run\n\nWhy is it red?")).toBe(false);
  expect(showMessage("Carry on where you left off.\n\n---\n\nThe work")).toBe(false);
  expect(showMessage("Why does it say this?\n\n# This run\n\nYou are one stage of an automatic run.")).toBe(false);
});
