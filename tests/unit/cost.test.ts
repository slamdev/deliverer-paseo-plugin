import { expect, test } from "vitest";
import { costOf, countCost } from "../../dev/whole-run/cost";

interface Message {
  id: string;
  session?: string;
  model?: string;
  at?: string;
  input?: number;
  output?: number;
  cacheRead?: number;
  written5m?: number;
  written1h?: number;
}

// A line of a transcript, as Claude Code writes it.
function line({ id, session = "refine", model = "claude-opus-5-6", at = "21:39:43", ...tokens }: Message): string {
  const { input = 0, output = 0, cacheRead = 0, written5m = 0, written1h = 0 } = tokens;
  const usage = {
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: written5m + written1h,
    cache_creation: { ephemeral_5m_input_tokens: written5m, ephemeral_1h_input_tokens: written1h },
  };
  const timestamp = `2026-12-26T${at}.000Z`;
  return JSON.stringify({ type: "assistant", sessionId: session, timestamp, message: { id, model, usage } });
}

// Two agents of the recorded Simple run, with what Paseo said that each had cost.
test.each([
  ["claude-opus-5-6", { input: 66, output: 13_953, cacheRead: 1_189_458, written1h: 56_414 }, 0.9689],
  ["claude-sonnet-5-6", { input: 12, output: 1_406, cacheRead: 176_415, written1h: 22_276 }, 0.121],
])("agrees with Paseo to the cent on %s", (model, tokens, dollars) => {
  expect(countCost([line({ id: "1", model, ...tokens })])[0]?.dollars).toBeCloseTo(dollars, 2);
});

test("a cache entry for 5 minutes costs less than one for an hour", () => {
  const cost = (tokens: object) => countCost([line({ id: "1", ...tokens })])[0]?.dollars;
  expect(cost({ written5m: 1_000_000 })).toBeCloseTo(5);
  expect(cost({ written1h: 1_000_000 })).toBeCloseTo(8);
});

test("counts a message once, with the last usage that was written for it", () => {
  const lines = [
    line({ id: "1", output: 10, at: "21:39:43" }),
    line({ id: "1", output: 250, at: "21:39:45" }),
    line({ id: "2", output: 50, at: "21:40:00" }),
  ];
  expect(countCost(lines)).toMatchObject([
    {
      messages: 2,
      tokens: { output: 300 },
      startedAt: "2026-12-26T21:39:43.000Z",
      endedAt: "2026-12-26T21:40:00.000Z",
    },
  ]);
});

test("a session begins with its prompt, also one that never got an answer", () => {
  const prompt = (sessionId: string, at: string) =>
    JSON.stringify({ type: "user", sessionId, timestamp: `2026-12-26T${at}.000Z` });
  const lines = [prompt("refine", "21:39:40"), line({ id: "1", at: "21:39:43" }), prompt("spec", "21:41:23")];
  expect(countCost(lines)).toMatchObject([
    { messages: 1, startedAt: "2026-12-26T21:39:40.000Z", endedAt: "2026-12-26T21:39:43.000Z" },
    { messages: 0, dollars: 0, startedAt: "2026-12-26T21:41:23.000Z" },
  ]);
});

test("tells the sessions apart", () => {
  const lines = [line({ id: "1", output: 100 }), line({ id: "2", session: "spec", output: 200 })];
  expect(countCost(lines)).toMatchObject([
    { session: "refine", tokens: { output: 100 } },
    { session: "spec", tokens: { output: 200 } },
  ]);
});

test("tells how many messages are from subagents of Claude's own", () => {
  const ofSubagent = JSON.stringify({ ...(JSON.parse(line({ id: "2" })) as object), isSidechain: true });
  expect(countCost([line({ id: "1" }), ofSubagent])).toMatchObject([{ messages: 2, fromSubagents: 1 }]);
});

test("a model without a known price is named, and never counts as free", () => {
  const lines = [
    line({ id: "1", output: 100 }),
    line({ id: "2", model: "claude-opus-9", output: 100 }),
    line({ id: "3", output: 100 }),
    line({ id: "4", session: "spec", output: 100 }),
  ];
  const sessions = countCost(lines);
  expect(sessions).toMatchObject([
    { models: ["claude-opus-5-6", "claude-opus-9"], tokens: { output: 300 }, dollars: undefined },
    { models: ["claude-opus-5-6"], dollars: 0.002 },
  ]);
  expect(() => costOf(sessions)).toThrow("claude-opus-9");
});

test("fails if a message does not say what it used", () => {
  const message = { id: "1", model: "claude-opus-5-6" };
  expect(() => countCost([JSON.stringify({ type: "assistant", sessionId: "refine", message })])).toThrow("usage");
});

test("passes over what no call to Claude was made for, and a line that a killed Claude left half written", () => {
  const lines = [
    line({ id: "1", output: 100 }),
    line({ id: "2", model: "<synthetic>" }),
    line({ id: "3" }).slice(0, 40),
  ];
  expect(countCost(lines)).toMatchObject([{ messages: 1, models: ["claude-opus-5-6"] }]);
});
