import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { runSubscription } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { noPaseo, renderInPaseo, surfaceProps } from "./render";
import { Subscriptions } from "./subscriptions";

// The first prompt that the server tests expect of the server part.
const prompt = readFileSync(path.join(import.meta.dirname, "../server/prompts/refine.txt"), "utf8");
const work = "Visitors leave their address to get the newsletter";

let client: ReturnType<typeof loadClientPart>;
let server: Subscriptions;

beforeEach(() => {
  client = loadClientPart();
  server = new Subscriptions();
});

// Draws a message as Paseo does in a chat: `false` when the plugin leaves it to Paseo.
function showMessage(text: string, agentId = "agent-1"): boolean {
  const [item] =
    client.transformers[0]?.transform({ item: { type: "user_message", text }, phase: "complete" })?.items ?? [];
  if (!item) return false;
  const renderer = client.renderers.find(({ kind, version }) => kind === item.kind && version === item.version);
  if (!renderer) throw new Error(`Nothing draws "${item.kind}"`);
  const data = renderer.schema.parse(JSON.parse(JSON.stringify(item.data)));
  const props = { ...surfaceProps, agentId, workspaceId: "workspace-1", timestamp: new Date(0) };
  renderInPaseo(
    <renderer.Component {...props} item={{ ...item, data }} />,
    () => Promise.reject(new Error("The card makes no calls")),
    noPaseo,
    server,
  );
  return true;
}

test("folds the first prompt into a card with the stage and the typed work", async () => {
  const agents = [{ id: "agent-1", startedWith: work, created: true, error: null, round: null }];
  server.send(runSubscription, { run: { work, stages: [{ name: "Refine", agents }] } });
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

// The transformer sees every message of every chat on the host.
test("leaves every other message to Paseo", () => {
  expect(showMessage("Fix the login")).toBe(false);
  expect(showMessage("# This run\n\nWhy is it red?")).toBe(false);
  expect(showMessage("Carry on where you left off.\n\n---\n\nThe work")).toBe(false);
});
