import type { PluginPaseoApi, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, test } from "vitest";
import { type AgentView, runSubscription, type StageView } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { noPaseo, OpenPanel, renderInPaseo } from "./render";
import { Subscriptions, triedSkills } from "./subscriptions";

type Snapshot = Awaited<ReturnType<PluginPaseoApi["providers"]["waitForReady"]>>;

const skills = "0123456 · 2026-12-24";
const opus = { provider: "claude", model: "claude-opus-5-6", thinking: "high" };
const gpt = { provider: "codex", model: "gpt-6" };

const agent = (name: string, more: Partial<AgentView> = {}): AgentView => ({
  id: name,
  name,
  state: "running",
  failure: [],
  startedWith: "",
  skills: triedSkills,
  created: true,
  round: null,
  sentRounds: [],
  children: [],
  ...more,
});

let server: Subscriptions;

beforeEach(() => {
  server = new Subscriptions();
});

// Paseo's list of providers, as far as names are taken from it.
const listing = async () =>
  ({
    entries: [
      {
        provider: "claude",
        label: "Claude",
        // It can have been switched off since.
        enabled: false,
        status: "ready",
        models: [
          {
            id: "claude-opus-5-6",
            aliases: ["opus"],
            label: "Opus 5.6",
            thinkingOptions: [{ id: "high", label: "High" }],
          },
        ],
      },
    ],
  }) as unknown as Snapshot;

async function openRunTab(stages: StageView[], waitForReady: () => Promise<Snapshot> = listing) {
  server.send(runSubscription, { run: { work: "Visitors book a table", stages, summary: null } });
  const RunTab = loadClientPart(server).panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  const answer = () => Promise.reject(new Error("The tab makes no calls"));
  await act(async () =>
    renderInPaseo(<OpenPanel Component={RunTab} />, answer, { ...noPaseo, providers: { waitForReady } }, server),
  );
}

const outline = () => within(screen.getByRole("group", { name: "Run outline" }));
const lines = () =>
  outline()
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);

test("names provider, model and level after the state, and a screen reader hears only the state", async () => {
  const stats = { uses: [opus] };
  await openRunTab([
    { name: "Refine", state: "running", stats, agents: [agent("Refine", { stats })] },
    { name: "Spec", state: "not started", agents: [] },
  ]);
  await waitFor(() => expect(lines()).toEqual([`Refinerunningclaude · Opus 5.6 · high${skills}`, "Specnot started"]));
  expect(outline().getByRole("button", { name: "Refine, running" })).toBeTruthy();
});

test("a stage names each combination, and a line leaves out what is not known", async () => {
  const lone = { uses: [{ provider: "pi" }] };
  await openRunTab([
    {
      name: "Refine",
      state: "running",
      stats: { uses: [opus, gpt] },
      agents: [
        agent("Refine", { state: "stopped", replaced: true, stats: { uses: [opus] } }),
        agent("Refine", {
          id: "agent-2",
          stats: { uses: [gpt] },
          children: [
            { id: "child-1", name: "Explore", state: "finished", depth: 1, stats: lone },
            { id: "child-2", name: "Read", state: "running", depth: 2 },
          ],
        }),
      ],
    },
  ]);
  await waitFor(() =>
    expect(lines()).toEqual([
      `Refinerunningclaude · Opus 5.6 · high, codex · gpt-6${skills}`,
      "Explorefinishedpi",
      "Readrunning",
      "Refinereplacedclaude · Opus 5.6 · high",
    ]),
  );
});

// The first agent failed before Claude had said what "opus" stands for.
test("a stage names a model once that Paseo knows by two ids", async () => {
  const stats = { uses: [{ ...opus, model: "opus" }, opus] };
  await openRunTab([{ name: "Refine", state: "running", stats, agents: [agent("Refine")] }]);
  await waitFor(() => expect(lines()).toEqual([`Refinerunningclaude · Opus 5.6 · high${skills}`]));
});

test("names the model by its id until Paseo has listed its providers, and where that fails", async () => {
  const stats = { uses: [opus] };
  const byId = `Refinerunningclaude · claude-opus-5-6 · high${skills}`;
  const { promise, resolve } = Promise.withResolvers<Snapshot>();
  const stages: StageView[] = [{ name: "Refine", state: "running", stats, agents: [agent("Refine")] }];
  await openRunTab(stages, () => promise);
  await waitFor(() => expect(lines()).toEqual([byId]));
  await act(async () => resolve(await listing()));
  await waitFor(() => expect(lines()).toEqual([`Refinerunningclaude · Opus 5.6 · high${skills}`]));

  cleanup();
  await openRunTab(stages, () => Promise.reject(new Error("Timed out waiting for provider discovery")));
  await waitFor(() => expect(lines()).toEqual([byId]));
});
