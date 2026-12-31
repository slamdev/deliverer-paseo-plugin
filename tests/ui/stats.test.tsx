import type { PluginPaseoApi, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { onlineManager } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { runSubscription, type RunView, type StageView } from "../../shared/run";
import { loadClientPart } from "./client-part";
import { agent, lines, outline } from "./made-up-run";
import { noPaseo, OpenPanel, renderInPaseo } from "./render";
import { Subscriptions } from "./subscriptions";

type Snapshot = Awaited<ReturnType<PluginPaseoApi["providers"]["waitForReady"]>>;

const skills = "0123456 · 2026-12-24";
const opus = { provider: "claude", model: "claude-opus-5-6", thinking: "high" };
const gpt = { provider: "codex", model: "gpt-6" };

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

const send = (stages: StageView[], above: Pick<RunView, "stats" | "phaseStats"> = {}) =>
  server.send(runSubscription, { run: { work: "Visitors book a table", stages, ...above, summary: null } });

async function openRunTab(
  stages: StageView[],
  waitForReady: () => Promise<Snapshot> = listing,
  above?: Pick<RunView, "stats" | "phaseStats">,
) {
  send(stages, above);
  const RunTab = loadClientPart(server).panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  const answer = () => Promise.reject(new Error("The tab makes no calls"));
  await act(async () =>
    renderInPaseo(<OpenPanel Component={RunTab} />, answer, { ...noPaseo, providers: { waitForReady } }, server),
  );
}

test("names provider, model and level after the state, and a screen reader hears only the state", async () => {
  const stats = { uses: [opus] };
  await openRunTab([
    { name: "Refine", state: "running", stats, agents: [agent("Refine", "running", { stats })] },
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
        agent("Refine", "stopped", { replaced: true, stats: { uses: [opus] } }),
        agent("Refine", "running", {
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
  await openRunTab([{ name: "Refine", state: "running", stats, agents: [agent("Refine", "running")] }]);
  await waitFor(() => expect(lines()).toEqual([`Refinerunningclaude · Opus 5.6 · high${skills}`]));
});

test("names the model by its id until Paseo has listed its providers, and where that fails", async () => {
  const stats = { uses: [opus] };
  const byId = `Refinerunningclaude · claude-opus-5-6 · high${skills}`;
  const { promise, resolve } = Promise.withResolvers<Snapshot>();
  const stages: StageView[] = [{ name: "Refine", state: "running", stats, agents: [agent("Refine", "running")] }];
  await openRunTab(stages, () => promise);
  await waitFor(() => expect(lines()).toEqual([byId]));
  await act(async () => resolve(await listing()));
  await waitFor(() => expect(lines()).toEqual([`Refinerunningclaude · Opus 5.6 · high${skills}`]));

  cleanup();
  await openRunTab(stages, () => Promise.reject(new Error("Timed out waiting for provider discovery")));
  await waitFor(() => expect(lines()).toEqual([byId]));
});

// Paseo can still be starting when the tab is opened.
test("names the model by its label a while after the list of providers failed to load, and then asks no more", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => void vi.useRealTimers());
  const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
  const isStarting = new Error("Paseo is starting");
  const waitForReady = vi.fn(listing).mockRejectedValueOnce(isStarting).mockRejectedValueOnce(isStarting);
  const stats = { uses: [opus] };
  await openRunTab([{ name: "Refine", state: "running", stats, agents: [agent("Refine", "running")] }], waitForReady);
  await pass(10);
  expect(waitForReady).toHaveBeenCalledTimes(1);
  expect(lines()).toEqual([`Refinerunningclaude · claude-opus-5-6 · high${skills}`]);
  await pass(60);
  await pass(60);
  expect(lines()).toEqual([`Refinerunningclaude · Opus 5.6 · high${skills}`]);
  await pass(600);
  expect(waitForReady).toHaveBeenCalledTimes(3);
});

// A browser without a network can still reach Paseo on its own machine.
test("names the model by its label while the browser is offline", async () => {
  onlineManager.setOnline(false);
  onTestFinished(() => onlineManager.setOnline(true));
  const stats = { uses: [opus] };
  await openRunTab([{ name: "Refine", state: "running", stats, agents: [agent("Refine", "running")] }]);
  await waitFor(() => expect(lines()).toEqual([`Refinerunningclaude · Opus 5.6 · high${skills}`]));
});

// From the first minute of a stage to a stage that waits for days.
test.for([
  [{ working: 42, elapsed: 185 }, "42 min of 3 h 5 min"],
  [{ working: 42, elapsed: 42 }, "42 min"],
  [{ working: 0, elapsed: 0 }, "<1 min"],
  [{ working: 0, elapsed: 7 }, "<1 min of 7 min"],
  [{ working: 59, elapsed: 60 }, "59 min of 1 h"],
  [{ working: 180, elapsed: 1565 }, "3 h of 26 h 5 min"],
  // A chat after the finish.
  [{ working: 50, elapsed: 42 }, "50 min of 42 min"],
] as const)("shows the times %o as %s", async ([times, words]) => {
  const stats = { times, uses: [] };
  await openRunTab([{ name: "Refine", state: "running", stats, agents: [agent("Refine", "running")] }]);
  expect(lines()).toEqual([`Refinerunning${words}${skills}`]);
});

test("the times stand before the provider, and what has not started shows none", async () => {
  const line = (working: number, elapsed: number) => ({ times: { working, elapsed }, uses: [opus] });
  const explorer = { id: "child-1", name: "Explore", state: "finished", depth: 1, stats: line(3, 4) } as const;
  await openRunTab([
    {
      name: "Work the map",
      state: "running",
      stats: line(8, 9),
      agents: [agent("What does the law ask?", "running", { stats: line(5, 6), children: [explorer] })],
      waitingTickets: [{ reference: "#12", title: "How often is there a mail?", type: "grilling" }],
    },
    { name: "Spec", state: "not started", agents: [] },
  ]);
  const uses = "claude · Opus 5.6 · high";
  await waitFor(() =>
    expect(lines()).toEqual([
      `Work the maprunning8 min of 9 min · ${uses}${skills}`,
      `What does the law ask?running5 min of 6 min · ${uses}`,
      `Explorefinished3 min of 4 min · ${uses}`,
      "How often is there a mail?grilling · waits to start",
      "Specnot started",
    ]),
  );
  expect(outline().getByRole("button", { name: "Explore, finished" })).toBeTruthy();
});

test.for([
  [{ dollars: 6.1, isComplete: true }, " · $6.10"],
  // The sum of 0.1 and 0.2.
  [{ dollars: 0.30000000000000004, isComplete: true }, " · $0.30"],
  [{ dollars: 1234.567, isComplete: true }, " · $1234.57"],
  [{ dollars: 4.1, isComplete: false }, " · $4.10+"],
  [{ isComplete: false }, " · no cost"],
  // During an agent's first turn.
  [undefined, ""],
] as const)("shows the cost %o as “%s” between the times and the provider", async ([cost, words]) => {
  const stats = { times: { working: 42, elapsed: 185 }, ...(cost && { cost }), uses: [opus] };
  await openRunTab([{ name: "Refine", state: "running", stats, agents: [agent("Refine", "running")] }]);
  await waitFor(() =>
    expect(lines()).toEqual([`Refinerunning42 min of 3 h 5 min${words} · claude · Opus 5.6 · high${skills}`]),
  );
});

const beside = (element: HTMLElement) => element.nextElementSibling?.textContent;

test("the run's stats stand beside its title and a phase's beside its heading, which keeps its name", async () => {
  const stages: StageView[] = [
    { name: "Refine", state: "finished", agents: [agent("Refine", "finished")] },
    { name: "Implement", state: "running", agents: [agent("Implement", "running")] },
    { name: "Merge", state: "not started", agents: [] },
  ];
  const timesOf = (working: number, elapsed: number) => ({ times: { working, elapsed } });
  await openRunTab(stages, listing, {
    stats: { ...timesOf(42, 185), cost: { dollars: 4.1, isComplete: false } },
    phaseStats: {
      Plan: { ...timesOf(12, 12), cost: { dollars: 4.1, isComplete: true } },
      Build: { ...timesOf(30, 45), cost: { isComplete: false } },
    },
  });
  const phases = () =>
    outline()
      .getAllByRole("heading")
      .map((heading) => [heading.textContent, beside(heading)]);
  expect(phases()).toEqual([
    ["Plan", "12 min · $4.10"],
    ["Build", "30 min of 45 min · no cost"],
    ["Ship", undefined],
  ]);
  expect(outline().getByRole("heading", { name: "Build", level: 2 })).toBeTruthy();
  expect(beside(screen.getByText("Run"))).toBe("42 min of 3 h 5 min · $4.10+");

  await act(async () => send(stages, { stats: timesOf(43, 186), phaseStats: { Build: timesOf(31, 46) } }));
  expect(phases()).toEqual([
    ["Plan", undefined],
    ["Build", "31 min of 46 min"],
    ["Ship", undefined],
  ]);
  expect(beside(screen.getByText("Run"))).toBe("43 min of 3 h 6 min");

  // A run from before the update.
  await act(async () => send(stages));
  expect(phases().map(([, times]) => times)).toEqual([undefined, undefined, undefined]);
  expect(beside(screen.getByText("Run"))).toBeUndefined();
});
