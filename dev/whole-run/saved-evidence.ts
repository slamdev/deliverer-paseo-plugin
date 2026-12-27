import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { answerSchema } from "../../shared/questions.ts";
import { reasonOf } from "../../shared/reason-of.ts";
import { type StageId, STAGE_NAMES } from "../../shared/stages.ts";
import type { Facts } from "./evidence.ts";
import { parseStoredRun, type StoredRun } from "./stored-run.ts";

// The files in the evidence folder of a run that its verdict is given from, besides facts.json and stored-run.json.

const stageIdSchema = z.enum(Object.keys(STAGE_NAMES) as [StageId, ...StageId[]]);

const pressSchema = z.object({ kind: z.string(), did: z.string() });

// `paseo logs`. Only messages have a text, and only tool calls a name.
const chatSchema = z.object({
  items: z.array(z.object({ type: z.string(), text: z.string().optional(), name: z.string().optional() })),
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

const leftoversSchema = z.object({
  // Paseo's, also those that it shows nobody.
  workspaces: z.array(z.object({ workspaceId: z.string(), name: z.string() })),
  // Git's, and first the clone itself.
  worktrees: z.array(z.object({ folder: z.string(), branch: z.string().nullable(), uncommitted: z.array(z.string()) })),
});

// `gh pr view <the reported PR> --json` with these fields, once the run has ended. GitHub forgets the closing references of
// deleted issues, so before the clearing.
const pullRequestSchema = z.object({
  url: z.string(),
  headRefName: z.string(),
  state: z.string(),
  isDraft: z.boolean(),
  statusCheckRollup: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string() })),
  closingIssuesReferences: z.array(z.object({ url: z.string() })),
});

const restartSchema = z.object({
  at: z.string(),
  // The agents that the stored run had in a turn just before.
  cutOff: z.array(z.string()),
  // Missing if no question round was open.
  openRound: z
    .object({
      agentId: z.string(),
      // The round in the stored run just before the restart, with the draft in its answers, and some seconds after.
      before: z.object({ id: z.string(), sent: z.boolean(), answers: z.array(answerSchema) }),
      after: z.object({ id: z.string(), sent: z.boolean(), answers: z.array(answerSchema) }),
      // What the Run tab then showed as the answer to the first question. `null` if it didn't show the round.
      shown: answerSchema.nullable(),
    })
    .optional(),
});

// One look at GitHub's check and one at the Run tab, side by side. Only from the PR stage, and only if both succeeded.
const prReadingSchema = z.object({
  at: z.string(),
  checks: z.array(z.object({ name: z.string(), status: z.string() })),
  // The state of PR in the run outline, such as "running" or "finished".
  shownAs: z.string(),
});

// What a transcript of Claude's says of who worked. One for each agent, whichever sessions it had.
const transcriptSchema = z.object({
  // `null` for sessions that could not be matched with an agent.
  agentId: z.string().nullable(),
  // Every model that a message in it is from.
  models: z.array(z.string()),
  // How many lines are from a subagent of Claude's own.
  subagentLines: z.number(),
});

export type Press = z.infer<typeof pressSchema>;
export type AgentDetails = z.infer<typeof agentDetailsSchema>;
export type CodeLook = z.infer<typeof codeLookSchema>;
export type Leftovers = z.infer<typeof leftoversSchema>;
export type PullRequest = z.infer<typeof pullRequestSchema>;
export type Restart = z.infer<typeof restartSchema>;
export type PrReading = z.infer<typeof prReadingSchema>;
export type Transcript = z.infer<typeof transcriptSchema>;

/** What is saved of a run. A field is missing if its file is: the run didn't get that far, or saving it failed. */
export interface SavedEvidence {
  facts: Facts;
  storedRun?: StoredRun;
  // presses.jsonl
  presses?: Press[];
  // chats/<agent id>.json
  chats: Map<string, z.infer<typeof chatSchema>["items"]>;
  // agent-details.json, of all agents that Paseo has.
  agentDetails?: AgentDetails[];
  // code-looks.jsonl, one for each time that a stage ended or Implement started.
  codeLooks?: CodeLook[];
  // leftovers.json
  leftovers?: Leftovers;
  // pull-request.json
  pullRequest?: PullRequest;
  // restart.json, unless Paseo was not restarted.
  restart?: Restart;
  // pr-readings.jsonl
  prReadings?: PrReading[];
  // transcripts.json
  transcripts?: Transcript[];
}

/** Reads the evidence folder of a run. Fails if a file is there and is not what it should be. */
export function readEvidence(folder: string): SavedEvidence {
  function read<Content>(name: string, parse: (content: string) => Content): Content | undefined {
    const file = path.join(folder, name);
    if (!existsSync(file)) return undefined;
    try {
      return parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(`${name} can't be read: ${reasonOf(error)}`, { cause: error });
    }
  }
  const json =
    <Content>(schema: z.ZodType<Content>) =>
    (content: string) =>
      schema.parse(JSON.parse(content));
  const lines =
    <Content>(schema: z.ZodType<Content>) =>
    (content: string) =>
      content
        .split("\n")
        .filter(Boolean)
        .map((line) => schema.parse(JSON.parse(line)));

  const facts = read("facts.json", (content) => JSON.parse(content) as Facts);
  if (!facts) throw new Error("facts.json is missing");
  const chats = existsSync(path.join(folder, "chats")) ? readdirSync(path.join(folder, "chats")) : [];
  return {
    facts,
    storedRun: read("stored-run.json", parseStoredRun),
    presses: read("presses.jsonl", lines(pressSchema)),
    chats: new Map(
      chats.map((name) => [path.basename(name, ".json"), read(`chats/${name}`, json(chatSchema))?.items ?? []]),
    ),
    agentDetails: read("agent-details.json", json(z.array(agentDetailsSchema))),
    codeLooks: read("code-looks.jsonl", lines(codeLookSchema)),
    leftovers: read("leftovers.json", json(leftoversSchema)),
    pullRequest: read("pull-request.json", json(pullRequestSchema)),
    restart: read("restart.json", json(restartSchema)),
    prReadings: read("pr-readings.jsonl", lines(prReadingSchema)),
    transcripts: read("transcripts.json", json(z.array(transcriptSchema))),
  };
}
