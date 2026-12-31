import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { answerSchema, questionSchema } from "../../shared/questions.ts";
import { reasonOf } from "../../shared/reason-of.ts";
import { callCostSchema, humanAnswerSchema } from "../made-up-human.ts";
import { sessionCostSchema } from "./cost.ts";
import type { Facts } from "./evidence.ts";
import { parseStoredRun, stageIdSchema, type StoredRun } from "./stored-run.ts";

// The files in the evidence folder of a run that its verdict and its report are made from, besides facts.json and
// stored-run.json.

const pressSchema = z.object({
  at: z.string(),
  kind: z.string(),
  did: z.string(),
  // The id of the question round whose answers it sent.
  round: z.string().optional(),
});

// `paseo logs`. Only messages have a text, and only tool calls the rest. What another agent wrote counts as a tool call,
// so the prompt of a child agent does too. In the detail of a shell command both fields are texts.
const chatSchema = z.object({
  items: z.array(
    z.object({
      type: z.string(),
      text: z.string().optional(),
      name: z.string().optional(),
      status: z.string().optional(),
      error: z.unknown().optional(),
      detail: z.object({ command: z.unknown().optional(), output: z.unknown().optional() }).optional(),
      agentMessage: z.object({ text: z.string() }).optional(),
    }),
  ),
});

// `paseo inspect`.
const agentDetailsSchema = z.object({
  Id: z.string(),
  Name: z.string(),
  Provider: z.string(),
  Model: z.string().nullable(),
  Mode: z.string().nullable(),
  ParentAgentId: z.string().nullable(),
});

// Files are named from the root of the repository, and have changed since the run's branch left `main`.
const codeLookSchema = z.object({
  at: z.string(),
  // The stages that had ended by then.
  ended: z.array(stageIdSchema),
  implementStarted: z.boolean(),
  // The run's worktree, with what isn't committed.
  worktree: z.object({ branch: z.string().nullable(), files: z.array(z.string()) }),
  // Every other branch of the clone that has changed files. One on GitHub is called `origin/<name>`.
  branches: z.array(z.object({ name: z.string(), files: z.array(z.string()) })),
});

// The address that Spec reported, and the title of that issue right after. Trim may change it.
const publishedSpecSchema = z.object({ url: z.string(), title: z.string() });

const leftoversSchema = z.object({
  // Paseo's, also those that it shows nobody.
  workspaces: z.array(z.object({ workspaceId: z.string(), name: z.string() })),
  // Git's, and first the clone itself.
  worktrees: z.array(
    z.object({
      folder: z.string(),
      branch: z.string().nullable(),
      // `null` if the folder is gone.
      uncommitted: z.array(z.string()).nullable(),
    }),
  ),
});

// `gh pr view <the reported PR> --json` with these fields, once the run has ended.
const pullRequestSchema = z.object({
  url: z.string(),
  headRefName: z.string(),
  baseRefName: z.string(),
  state: z.string(),
  isDraft: z.boolean(),
  statusCheckRollup: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string() })),
  // GitHub links an issue only to a PR into the default branch, so its closing words are read from here.
  body: z.string(),
  // Both `null` until it is merged.
  mergedAt: z.string().nullable(),
  mergeCommit: z.object({ oid: z.string() }).nullable(),
});

// A release of the run, once that has ended, with the commit that its tag is on.
const releaseSchema = z.object({ tag: z.string(), commit: z.string() });

const roundStateSchema = z.object({ id: z.string(), sent: z.boolean(), answers: z.array(answerSchema) });

const restartSchema = z.object({
  at: z.string(),
  // The agents that the stored run had in a turn just before.
  cutOff: z.array(z.string()),
  // Missing if no question round was open.
  openRound: z
    .object({
      agentId: z.string(),
      // The round in the stored run just before the restart, with the draft in its answers, and some seconds after.
      // `null` if it was gone then.
      before: roundStateSchema,
      after: roundStateSchema.nullable(),
      // What the Run tab then showed as the answer to the first question. `null` if it didn't show the round.
      shown: answerSchema.nullable(),
    })
    .optional(),
});

// One look at GitHub's check and one at the Run tab, side by side. Only from the PR stage, and only if both succeeded.
const prReadingSchema = z.object({
  at: z.string(),
  // The stages that had ended by then. The two recorded runs of the tests are older and lack it.
  ended: z.array(stageIdSchema).optional(),
  checks: z.array(z.object({ name: z.string(), status: z.string() })),
  // The state of PR in the run outline, such as "running" or "finished".
  shownAs: z.string(),
});

// What a session of Claude used, as its transcript says.
const agentCostSchema = sessionCostSchema.extend({
  // Missing if Paseo knows no agent for it.
  agentId: z.string().optional(),
});
// What the verdict needs of it.
const sessionSchema = agentCostSchema.pick({ agentId: true, models: true, fromSubagents: true });

// A question round, and how the made-up human answered it.
const askedRoundSchema = z.object({
  // When it had its answers, and `milliseconds` after the harness first saw it.
  at: z.string(),
  // The name of the agent that asked, and the round's id in the stored run.
  agent: z.string(),
  id: z.string(),
  questions: z.array(questionSchema),
  // Missing if the made-up human gave no valid answer.
  answers: z.array(humanAnswerSchema).optional(),
  // The calls to Claude for the answers, and how long they took together.
  calls: z.array(callCostSchema),
  milliseconds: z.number(),
});

// What the verdict needs of it.
const roundTimeSchema = askedRoundSchema.pick({ at: true, agent: true, id: true, milliseconds: true });

const allowedPromptSchema = z.object({ agent: z.string(), tool: z.string(), description: z.string() });

export type Press = z.infer<typeof pressSchema>;
export type AgentDetails = z.infer<typeof agentDetailsSchema>;
export type CodeLook = z.infer<typeof codeLookSchema>;
export type PublishedSpec = z.infer<typeof publishedSpecSchema>;
export type Leftovers = z.infer<typeof leftoversSchema>;
export type PullRequest = z.infer<typeof pullRequestSchema>;
export type Release = z.infer<typeof releaseSchema>;
export type Restart = z.infer<typeof restartSchema>;
export type PrReading = z.infer<typeof prReadingSchema>;
export type AgentCost = z.infer<typeof agentCostSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type AskedRound = z.infer<typeof askedRoundSchema>;
export type RoundTime = z.infer<typeof roundTimeSchema>;
export type AllowedPrompt = z.infer<typeof allowedPromptSchema>;
export type ChatItem = z.infer<typeof chatSchema>["items"][number];

/** What the verdict is given from. A field is missing if its file is: the run didn't get that far, or saving it failed. */
export interface SavedEvidence {
  facts: Facts;
  storedRun?: StoredRun;
  presses?: Press[];
  roundTimes?: RoundTime[];
  // By the agent's id.
  chats: Map<string, ChatItem[]>;
  // Of all agents that Paseo has.
  agentDetails?: AgentDetails[];
  // One for each time that a stage ended or Implement started.
  codeLooks?: CodeLook[];
  publishedSpec?: PublishedSpec;
  leftovers?: Leftovers;
  pullRequest?: PullRequest;
  releases?: Release[];
  // Missing too if Paseo was not restarted.
  restart?: Restart;
  prReadings?: PrReading[];
  sessions?: Session[];
}

/** What the report is written from, besides what the harness still knows. */
export interface ReportedEvidence extends Pick<SavedEvidence, "storedRun" | "chats"> {
  // Missing if they are not known.
  costs?: AgentCost[];
  // These three are missing if their file can't be read. Without a file there were none.
  rounds?: AskedRound[];
  prompts?: AllowedPrompt[];
  restart?: Restart | null;
  // Why a file can't be read, for each.
  faults: string[];
}

// A file that is there and is not what it should be is a fault, by its name, and gives the same as a missing one.
function openFolder(folder: string) {
  const faults = new Map<string, string>();
  function read<Content>(name: string, parse: (content: string) => Content): Content | undefined {
    const file = path.join(folder, name);
    if (!existsSync(file)) return undefined;
    try {
      return parse(readFileSync(file, "utf8"));
    } catch (error) {
      faults.set(name, `${name} can't be read: ${reasonOf(error)}`);
      return undefined;
    }
  }
  const readJson = <Content>(name: string, schema: z.ZodType<Content>) =>
    read(name, (content) => schema.parse(JSON.parse(content)));
  const readLines = <Content>(name: string, schema: z.ZodType<Content>) =>
    read(name, (content) =>
      content
        .split("\n")
        .filter(Boolean)
        .map((line) => schema.parse(JSON.parse(line))),
    );
  function readChats(): SavedEvidence["chats"] {
    const chats: SavedEvidence["chats"] = new Map();
    for (const name of existsSync(path.join(folder, "chats")) ? readdirSync(path.join(folder, "chats")) : []) {
      const chat = readJson(`chats/${name}`, chatSchema);
      if (chat) chats.set(path.basename(name, ".json"), chat.items);
    }
    return chats;
  }
  return { faults, read, readJson, readLines, readChats };
}

/** Reads what a verdict needs of the evidence folder. Fails if a file is there and is not what it should be. */
export function readEvidence(folder: string): SavedEvidence {
  const { faults, read, readJson, readLines, readChats } = openFolder(folder);
  const facts = read("facts.json", (content) => JSON.parse(content) as Facts);
  const evidence = {
    storedRun: read("stored-run.json", parseStoredRun),
    presses: readLines("presses.jsonl", pressSchema),
    roundTimes: readLines("rounds.jsonl", roundTimeSchema),
    chats: readChats(),
    agentDetails: readJson("agent-details.json", z.array(agentDetailsSchema)),
    codeLooks: readLines("code-looks.jsonl", codeLookSchema),
    publishedSpec: readJson("published-spec.json", publishedSpecSchema),
    leftovers: readJson("leftovers.json", leftoversSchema),
    pullRequest: readJson("pull-request.json", pullRequestSchema),
    releases: readJson("releases.json", z.array(releaseSchema)),
    restart: readJson("restart.json", restartSchema),
    prReadings: readLines("pr-readings.jsonl", prReadingSchema),
    sessions: readJson("costs.json", z.array(sessionSchema)),
  };
  if (faults.size > 0) throw new Error([...faults.values()].join("\n"));
  if (!facts) throw new Error("facts.json is missing");
  return { facts, ...evidence };
}

/** Reads what a report needs of the evidence folder, as far as it can be read. */
export function readForReport(folder: string): ReportedEvidence {
  const { faults, read, readJson, readLines, readChats } = openFolder(folder);
  const orNone = <Content, None>(name: string, content: Content | undefined, none: None) =>
    faults.has(name) ? undefined : (content ?? none);
  const storedRun = read("stored-run.json", parseStoredRun);
  const costs = readJson("costs.json", z.array(agentCostSchema));
  const rounds = readLines("rounds.jsonl", askedRoundSchema);
  const prompts = readLines("permission-prompts.jsonl", allowedPromptSchema);
  const restart = readJson("restart.json", restartSchema);
  const chats = readChats();
  return {
    storedRun,
    chats,
    costs,
    rounds: orNone("rounds.jsonl", rounds, []),
    prompts: orNone("permission-prompts.jsonl", prompts, []),
    restart: orNone("restart.json", restart, null),
    faults: [...faults.values()],
  };
}
