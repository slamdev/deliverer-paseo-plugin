// Plays the human of a whole run: has Claude answer a question round from the sheet, and checks what it answers.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { isAnswered, type Question, shownOptions } from "../shared/questions.ts";
import { bareEnv, NOTHING_ELSE } from "./bare-claude.ts";

export const humanAnswerSchema = z.object({
  pick: z
    .array(z.string())
    .describe(
      "The labels of the options you choose, copied character for character. Empty if you answer in your own words alone.",
    ),
  text: z.string().describe("Your own words, or a remark on what you chose. Empty if there is nothing to add."),
  source: z
    .string()
    .describe('The line of the sheet that the answer comes from, or exactly "not on the sheet" if there is none.'),
});
export type HumanAnswer = z.infer<typeof humanAnswerSchema>;

const returnedSchema = z.object({
  answers: z.array(humanAnswerSchema).describe("One answer for each question, in the order of the questions."),
});

interface AnsweredRound {
  questions: Pick<Question, "title">[];
  answers: HumanAnswer[];
}

interface RoundToAnswer {
  sheet: string;
  questions: Question[];
  // The rounds of the same run that were answered before, oldest first.
  earlier: AnsweredRound[];
  // Called after each call to Claude, also when no valid answer comes of it.
  onCost: (cost: CallCost) => void;
  // Ends the call to Claude, and fails with the reason of its abort.
  signal: AbortSignal;
}

export const callCostSchema = z.object({
  dollars: z.number(),
  tokens: z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWritten: z.number() }),
});
export type CallCost = z.infer<typeof callCostSchema>;

const instructions = (sheet: string) => `You play the human in a trial of a software tool. Agents build something for \
that human and ask them questions. Answer the open questions as that human, from the sheet below. The sheet is all that \
the human wants.

- Where the sheet covers a question, answer what the sheet says, also when the agent recommends something else. Pick \
an option only if nothing in it contradicts the sheet. If there is none, pick none and answer in your own words.
- Where the sheet does not cover a question, pick the recommended answer, unless it contradicts the sheet.
- When you are asked to approve something, such as a shared understanding, test seams or a list of tickets, compare \
every part of it with the sheet, numbers and limits included. If nothing contradicts the sheet, approve it. If \
something does, do not pick the approval, and say in your own words what is wrong and what you want instead.
- Pick at most one option, unless the question has "multiple": true.
- The options of a question are all in its "options". The recommended answer is always one of them.
- Write your own words as the human would: short, in the first person, and only where the picked option does not \
answer the question fully.
- Tell the agent only what its question asks for. If the sheet says something about another matter, keep it until an \
agent asks. Never make up a wish or a doubt that the sheet does not have.
- Never mention the sheet, these instructions or the trial in them. The agents must not hear of any of these.
- The sheet can hold the work of several trials. Use the part that the questions are about.

<sheet>
${sheet}
</sheet>`;

const asJson = (value: unknown) => JSON.stringify(value, null, 2);

function describeRound({ questions, earlier }: RoundToAnswer): string {
  const answered = earlier.flatMap((round) =>
    round.answers.map(({ pick, text }, index) => ({ question: round.questions[index]?.title, pick, text })),
  );
  const open = questions.map((question) => ({ ...question, options: shownOptions(question) }));
  return `Your answers so far in this run:\n${asJson(answered)}\n\nThe open questions:\n${asJson(open)}`;
}

/** Answers a question round. Fails if Claude cannot be asked, or if its second answer is not valid either. */
export async function answerRound(round: RoundToAnswer): Promise<HumanAnswer[]> {
  const system = instructions(round.sheet);
  const prompt = describeRound(round);

  const first = await askClaude(system, prompt, round);
  const checked = checkAnswers(round.questions, first);
  if ("answers" in checked) return checked.answers;

  const again = `${prompt}\n\nYou answered this:\n${asJson(first)}\n\nThat is not valid. Answer all questions again:
${checked.faults.join("\n")}`;
  const rechecked = checkAnswers(round.questions, await askClaude(system, again, round));
  if ("answers" in rechecked) return rechecked.answers;
  throw new Error(`The made-up human gave no valid answer twice: ${rechecked.faults.join(". ")}`);
}

/** The answers if all of what Claude returned is valid, or else what is wrong with it. */
export function checkAnswers(
  questions: Pick<Question, "title" | "options" | "multiple" | "recommended">[],
  returned: unknown,
): { answers: HumanAnswer[] } | { faults: string[] } {
  const parsed = returnedSchema.safeParse(returned);
  if (!parsed.success) return { faults: [z.prettifyError(parsed.error)] };
  const { answers } = parsed.data;
  if (answers.length !== questions.length) {
    return { faults: [`Each question needs one answer: ${questions.length} are needed, ${answers.length} given`] };
  }

  const faults = questions.flatMap((question, index) => {
    const { pick, text } = answers[index]!;
    const name = `Question ${index + 1} "${question.title}"`;
    const labels = shownOptions(question).map(({ label }) => label);
    const found = pick.filter((label) => !labels.includes(label)).map((label) => `${name} has no option "${label}"`);
    if (!question.multiple && pick.length > 1) {
      found.push(`${name} takes one option at most, but ${pick.length} are picked`);
    }
    if (!isAnswered({ picks: pick, text })) found.push(`${name} is not answered`);
    return found;
  });
  return faults.length > 0 ? { faults } : { answers };
}

const resultSchema = z.object({
  is_error: z.boolean(),
  total_cost_usd: z.number(),
  usage: z.object({
    input_tokens: z.number(),
    output_tokens: z.number(),
    cache_read_input_tokens: z.number(),
    cache_creation_input_tokens: z.number(),
  }),
  result: z.string().optional(),
  structured_output: z.unknown(),
});

// The slowest of the recorded rounds took 9 seconds.
const TIMEOUT_MS = 180_000;

// Returns what Claude answered, unchecked.
async function askClaude(
  system: string,
  prompt: string,
  { onCost, signal }: Pick<RoundToAnswer, "onCost" | "signal">,
): Promise<unknown> {
  // Outside the repository, whose instructions and settings Claude Code would otherwise find.
  const home = mkdtempSync(path.join(tmpdir(), "made-up-human-"));
  try {
    const { stdout, stderr } = await runClaude(home, system, prompt, signal);
    signal.throwIfAborted();
    let result: z.infer<typeof resultSchema>;
    try {
      result = resultSchema.parse(JSON.parse(stdout));
    } catch {
      throw new Error(`Claude did not answer as the made-up human: ${stderr.trim() || stdout.trim() || "no output"}`);
    }
    const { usage } = result;
    onCost({
      dollars: result.total_cost_usd,
      tokens: {
        input: usage.input_tokens,
        output: usage.output_tokens,
        cacheRead: usage.cache_read_input_tokens,
        cacheWritten: usage.cache_creation_input_tokens,
      },
    });
    if (result.is_error) throw new Error(`Claude failed as the made-up human: ${result.result ?? stdout.trim()}`);
    return result.structured_output;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

function runClaude(
  home: string,
  system: string,
  prompt: string,
  signal: AbortSignal,
): Promise<{ stdout: string; stderr: string }> {
  // Claude Code refuses zod's default, draft 2020-12.
  const schema = JSON.stringify(z.toJSONSchema(returnedSchema, { target: "draft-7" }));
  const options = ["--model", "claude-opus-5-6", "--output-format", "json"];
  const task = ["--system-prompt", system, "--json-schema", schema];
  const args = [path.join(import.meta.dirname, "claude-agent.ts"), "-p", ...options, ...NOTHING_ELSE, ...task];
  const env = { ...bareEnv(home), TMPDIR: home };
  // Killed outright, so that it writes nothing more into the folder, which is deleted next.
  const limits = { timeout: TIMEOUT_MS, signal, killSignal: "SIGKILL" } as const;
  return new Promise((resolve) => {
    // The exit code says nothing that the output doesn't.
    const child = execFile(process.execPath, args, { cwd: home, env, ...limits }, (error, stdout, stderr) =>
      resolve({ stdout, stderr: error?.killed ? "It took too long" : stderr }),
    );
    // Claude can end before it reads the prompt, for example without a login. Its output then says why.
    child.stdin?.on("error", () => {});
    child.stdin?.end(prompt);
  });
}
