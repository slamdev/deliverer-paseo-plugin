import { z } from "zod";

// Dollars for a million tokens, from https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-27.
const PRICES: Record<string, { [Kind in keyof Tokens]: number }> = {
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2, written5m: 5, written1h: 8 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1, written5m: 2.5, written1h: 4 },
};
// What Claude Code names for a message that it wrote itself, without a call to Claude.
const NO_MODEL = "<synthetic>";

const tokensSchema = z.object({
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  // Written to the cache for 5 minutes, and for an hour.
  written5m: z.number(),
  written1h: z.number(),
});
type Tokens = z.infer<typeof tokensSchema>;

/** What one session of Claude used, with the subagents that Claude itself started in it. */
export const sessionCostSchema = z.object({
  session: z.string(),
  models: z.array(z.string()),
  messages: z.number(),
  // How many of them those subagents wrote.
  fromSubagents: z.number(),
  tokens: tokensSchema,
  // Missing if the price of one of its models is not known.
  dollars: z.number().optional(),
  // The first and the last message, those to Claude included.
  startedAt: z.string(),
  endedAt: z.string(),
});
export type SessionCost = z.infer<typeof sessionCostSchema>;

const messageSchema = z.object({ sessionId: z.string(), timestamp: z.string() });
const answerSchema = messageSchema.extend({
  isSidechain: z.boolean().optional(),
  message: z.object({
    id: z.string(),
    model: z.string(),
    usage: z.object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cache_read_input_tokens: z.number(),
      cache_creation: z.object({ ephemeral_5m_input_tokens: z.number(), ephemeral_1h_input_tokens: z.number() }),
    }),
  }),
});
type Answer = z.infer<typeof answerSchema>;

function parse<Content>(schema: z.ZodType<Content>, content: unknown): Content {
  const parsed = schema.safeParse(content);
  if (!parsed.success) throw new Error(`A transcript can't be read for its cost: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function readLine(line: string): z.infer<typeof messageSchema> | Answer | undefined {
  let content: { type?: unknown; message?: { model?: unknown } };
  try {
    content = JSON.parse(line);
  } catch {
    // A Claude that is killed can leave half a line.
    return undefined;
  }
  if (content.type === "user") return parse(messageSchema, content);
  if (content.type !== "assistant" || content.message?.model === NO_MODEL) return undefined;
  return parse(answerSchema, content);
}

function priceOf(model: string, tokens: Tokens): number | undefined {
  const prices = PRICES[model];
  if (!prices) return undefined;
  const kinds = Object.keys(prices) as (keyof Tokens)[];
  return kinds.reduce((sum, kind) => sum + (tokens[kind] * prices[kind]) / 1e6, 0);
}

/** Counts the lines of Claude's transcripts at list prices, without fees such as those for web searches. */
export function countCost(lines: Iterable<string>): SessionCost[] {
  // A message has a line for each of its parts, each with the usage so far.
  const answers = new Map<string, Answer>();
  const sessions = new Map<string, SessionCost>();
  for (const line of lines) {
    const read = readLine(line);
    if (!read) continue;
    if ("message" in read) answers.set(read.message.id, read);
    const { sessionId: session, timestamp } = read;
    const known = sessions.get(session);
    if (!known) {
      const tokens = { input: 0, output: 0, cacheRead: 0, written5m: 0, written1h: 0 };
      const times = { startedAt: timestamp, endedAt: timestamp };
      sessions.set(session, { session, models: [], messages: 0, fromSubagents: 0, tokens, dollars: 0, ...times });
    } else {
      if (timestamp < known.startedAt) known.startedAt = timestamp;
      if (timestamp > known.endedAt) known.endedAt = timestamp;
    }
  }

  for (const { sessionId, isSidechain, message } of answers.values()) {
    const { model, usage } = message;
    const session = sessions.get(sessionId)!;
    const tokens: Tokens = {
      input: usage.input_tokens,
      output: usage.output_tokens,
      cacheRead: usage.cache_read_input_tokens,
      written5m: usage.cache_creation.ephemeral_5m_input_tokens,
      written1h: usage.cache_creation.ephemeral_1h_input_tokens,
    };
    for (const kind of Object.keys(tokens) as (keyof Tokens)[]) session.tokens[kind] += tokens[kind];
    const price = priceOf(model, tokens);
    session.dollars = price === undefined || session.dollars === undefined ? undefined : session.dollars + price;
    session.messages += 1;
    if (isSidechain) session.fromSubagents += 1;
    if (!session.models.includes(model)) session.models.push(model);
  }
  return [...sessions.values()];
}

/** What these sessions cost together. Fails if a price is not known, so that no model counts as free. */
export function costOf(sessions: SessionCost[]): number {
  const unknown = new Set(sessions.flatMap(({ models }) => models.filter((model) => !PRICES[model])));
  if (unknown.size > 0) {
    throw new Error(`The price of ${[...unknown].join(", ")} is not known. Add it to dev/whole-run/cost.ts`);
  }
  return sessions.reduce((sum, { dollars }) => sum + dollars!, 0);
}

export const totalOf = (costs: { dollars: number }[]) => costs.reduce((sum, { dollars }) => sum + dollars, 0);
