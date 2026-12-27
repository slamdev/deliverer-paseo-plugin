import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { answerText, countQuestions, shownOptions } from "../../shared/questions.ts";
import { REMINDER } from "../../shared/reminder.ts";
import { STAGE_NAMES } from "../../shared/stages.ts";
import type { HumanAnswer } from "../made-up-human.ts";
import type { NotCleared } from "./clearing.ts";
import { totalOf } from "./cost.ts";
import type { AgentCost, Facts } from "./evidence.ts";
import type { AskedRound } from "./notes.ts";
import type { Restart } from "./saved-evidence.ts";
import { agentsOf, findRound, openRounds, parseStoredRun, type RunAgent, type StoredRun } from "./stored-run.ts";
import type { Verdict } from "./verdict.ts";

/** What the harness made of a run, in plain texts. */
interface Outcome {
  // Missing if it could not be given.
  verdict?: Verdict;
  findings: string[];
  // Missing if what the run made on GitHub could not be found out. Then all of it is still there.
  notCleared?: NotCleared[];
}

interface Chat {
  items: { type: string; text?: string; name?: string; status?: string; error?: unknown }[];
}

/** Writes `report.md` into the folder of a run, from the evidence and the screenshots that are saved in it. */
export function writeReport(folder: string, facts: Facts, { verdict, findings, notCleared }: Outcome): void {
  const evidence = path.join(folder, "evidence");
  const read = (file: string) => {
    const saved = path.join(evidence, file);
    return existsSync(saved) ? readFileSync(saved, "utf8") : undefined;
  };
  const readJson = <Content>(file: string) => {
    const content = read(file);
    return content === undefined ? undefined : (JSON.parse(content) as Content);
  };
  const readLines = <Line>(file: string) =>
    (read(file) ?? "")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Line);

  const stored = read("stored-run.json");
  const run = stored === undefined ? undefined : parseStoredRun(stored);
  const agents = run ? agentsOf(run) : [];
  const costs = readJson<AgentCost[]>("costs.json");
  const rounds = readLines<AskedRound>("rounds.jsonl");
  const prompts = readLines<{ agent: string; tool: string; description: string }>("permission-prompts.jsonl");
  const pictures = path.join(folder, "screenshots");
  const taken = existsSync(pictures) ? readdirSync(pictures) : [];
  const showPicture = (name: string, says: string) =>
    taken.includes(`${name}.png`) ? [`![${says}](screenshots/${name}.png)`] : [];
  const readChat = ({ id }: RunAgent) => readJson<Chat>(`chats/${id}.json`);

  const sections = [
    `# Whole run ${facts.name}`,
    list(describeRun(facts, costs, rounds)),
    "## Verdict",
    verdict ? describeVerdict(verdict) : "None was given.",
    "## Findings",
    list(findings.map(escape)),
    "## Not cleared on GitHub",
    list(
      notCleared?.map(({ address, why }) => escape(`${address}. ${why}`)),
      "What the run made there could not be found out, so nothing was cleared. All of it is still there.",
    ),
    "## Question rounds",
    ...describeRounds(run, rounds, showPicture),
    "## Questions without a line of the sheet",
    list(listUncovered(rounds)),
    "## Time, tokens and cost",
    describeCosts(run, agents, costs),
    "### Answering the questions",
    describeCalls(rounds),
    "## Reminders, refused reports and permission prompts",
    list([
      ...agents.flatMap((agent) => describeTroubles(agent, readChat(agent))),
      ...prompts.map(
        ({ agent, tool, description }) => `Permission prompt of ${escape(agent)}: ${escape(`${tool}, ${description}`)}`,
      ),
    ]),
    "## The restart",
    ...describeRestart(readJson<Restart>("restart.json"), agents, showPicture),
    "## The end",
    showPicture("end", "The page at the end of the run")[0] ?? "There is no screenshot of it.",
    "## Evidence",
    list(
      readdirSync(evidence, { withFileTypes: true })
        .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
        .toSorted()
        .map((name) => `[${name}](evidence/${name})`),
    ),
  ];
  writeFileSync(path.join(folder, "report.md"), `${sections.join("\n\n")}\n`);
}

const list = (entries: string[] | undefined, ifMissing = "Not known.") => {
  if (!entries) return ifMissing;
  return entries.length > 0 ? entries.map((entry) => `- ${entry.replaceAll("\n", "\n  ")}`).join("\n") : "None.";
};

const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

// For one line or one cell of a table. What is in backticks stays, except for `|`, which ends a cell there too.
const escape = (text: string) =>
  text
    .replaceAll(/\s+/g, " ")
    .trim()
    .split(/(`[^`]+`)/)
    .map((part, index) => (index % 2 === 1 ? part : part.replaceAll(/[\\<*]/g, "\\$&")))
    .join("")
    .replaceAll("|", "\\|");

const quote = (text: string) => text.replaceAll(/^/gm, "> ");

const dollars = (amount: number) => `$${amount.toFixed(2)}`;
const inThousands = (tokens: number) => (tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(1)}k`);

function duration(milliseconds: number): string {
  const seconds = Math.round(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
const between = (start: string, end: string) => duration(Date.parse(end) - Date.parse(start));

const callsOf = (rounds: AskedRound[]) => rounds.flatMap(({ calls }) => calls);

function describeRun(facts: Facts, costs: AgentCost[] | undefined, rounds: AskedRound[]): string[] {
  const { route, until, submittedAt, endedAt, endedEarly } = facts;
  const time =
    submittedAt === undefined || endedAt === undefined
      ? "The work was not submitted, or its start was refused"
      : `Submitted at ${submittedAt}, and ended after ${between(submittedAt, endedAt)}`;
  return [
    `Route ${route}, ${until === undefined ? "to its end" : `until ${STAGE_NAMES[until]}`}`,
    endedEarly === undefined ? "**Reached its end**" : `**Ended early**: ${escape(endedEarly)}`,
    time,
    `The agents cost ${costs ? dollars(totalOf(costs)) : "an unknown amount"}, and answering their questions ${dollars(totalOf(callsOf(rounds)))}`,
  ];
}

const describeVerdict = ({ points }: Verdict) =>
  table(
    ["", "Point", "Result", "What showed it"],
    points.map(({ number, claim, outcome, shown }) => [
      String(number),
      escape(claim),
      outcome === "failed" ? "**failed**" : outcome,
      shown.map(escape).join("<br>"),
    ]),
  );

function describeRounds(
  run: StoredRun | undefined,
  rounds: AskedRound[],
  showPicture: (name: string, says: string) => string[],
): string[] {
  const open = run ? openRounds(run) : [];
  const described = rounds.flatMap(({ agent, id, questions, answers }, index) => {
    const number = index + 1;
    const rows = questions.map(({ title }, at) => {
      const answer = answers?.[at];
      return [escape(title), answer ? answerOf(answer) : "No valid answer", answer ? escape(answer.source) : ""];
    });
    return [
      `### Round ${number}: ${escape(agent)}`,
      ...(run && findRound(run, id)?.sent !== true ? ["**These answers did not reach the agent.**"] : []),
      table(["Question", "Answer", "Line of the sheet"], rows),
      showQuestions(questions),
      ...showPicture(`round-${number}-asked`, `The first question of round ${number}`),
      ...showPicture(`round-${number}-answered`, `The answers of round ${number}, before they were sent`),
    ];
  });
  const unanswered = open
    .filter(({ round }) => !rounds.some(({ id }) => id === round.id))
    .flatMap(({ name, round }) => [`### Not answered: ${escape(name)}`, showQuestions(round.questions)]);
  const all = [...described, ...unanswered];
  return all.length > 0 ? all : ["None."];
}

const answerOf = ({ pick, text }: HumanAnswer) => escape([pick.join(", "), text].filter(Boolean).join(" - "));

function showQuestions(questions: AskedRound["questions"]): string {
  const shown = questions.map((question) => {
    const { title, body, recommended } = question;
    const options = shownOptions(question).map(({ label, detail }) => {
      const text = detail === undefined ? label : `${label}: ${detail}`;
      return `${escape(text)}${label === recommended ? " **(recommended)**" : ""}`;
    });
    // Quoted, so that nothing in the agent's Markdown reaches past its question.
    return `**${escape(title)}**\n\n${quote(`${body}\n\n${list(options)}`)}`;
  });
  const summary = `<summary>What was asked: ${countQuestions(questions.length)}</summary>`;
  return `<details>\n${summary}\n\n${shown.join("\n\n")}\n\n</details>`;
}

// The made-up human is asked for exactly these words, but nothing holds it to them.
const isUncovered = ({ source }: HumanAnswer) => source.trim() === "" || /\bnot on the sheet\b/i.test(source);

const listUncovered = (rounds: AskedRound[]) =>
  rounds.flatMap(({ questions, answers = [] }, index) =>
    answers.flatMap((answer, at) =>
      isUncovered(answer)
        ? [`Round ${index + 1}, ${escape(questions[at]?.title ?? "")}: answered with ${answerOf(answer)}`]
        : [],
    ),
  );

function describeRestart(
  restart: Restart | undefined,
  agents: RunAgent[],
  showPicture: (name: string, says: string) => string[],
): string[] {
  if (!restart) return ["Paseo was not restarted."];
  const cutOff = agents.filter(({ id }) => restart.cutOff.includes(id)).map(({ name }) => escape(name));
  const { openRound } = restart;
  const asking = agents.find(({ id }) => id === openRound?.agentId);
  const draft = openRound?.before.answers[0];
  return [
    `Paseo was restarted at ${restart.at}. In a turn just before: ${cutOff.join(", ") || "no agent"}. Point 5 of the \
verdict says who was told to go on.`,
    ...(asking && draft
      ? [
          `${escape(asking.name)} had an open question round, with this draft as its first answer: ${escape(answerText(draft))}`,
        ]
      : []),
    ...showPicture("restart-before", "The page before the restart"),
    ...showPicture("restart-after", "The same page some seconds after the restart, not reloaded"),
  ];
}

function describeCosts(run: StoredRun | undefined, agents: RunAgent[], costs: AgentCost[] | undefined): string {
  if (!costs) return "Not known.";
  const stageAgents = new Set(run?.agents.map(({ id }) => id));
  const row = (name: string, { models, startedAt, endedAt, tokens, dollars: amount }: AgentCost) => [
    name,
    models.join(", "),
    startedAt.slice(11, 19),
    between(startedAt, endedAt),
    ...[tokens.input, tokens.written5m + tokens.written1h, tokens.cacheRead, tokens.output].map(inThousands),
    dollars(amount),
  ];
  const known = agents.flatMap(({ id, name }) => {
    const shown = stageAgents.has(id) ? `**${escape(name)}**` : escape(name);
    const own = costs.filter(({ agentId }) => agentId === id);
    return own.length > 0 ? own.map((cost) => row(shown, cost)) : [[shown, "No transcript", ...Array(7).fill("")]];
  });
  const others = costs.filter(({ agentId }) => !agents.some(({ id }) => id === agentId));
  const rows = [
    ...known,
    ...others.map((cost) => row(`Not an agent of the run: session ${cost.session}`, cost)),
    ["**All**", ...Array(7).fill(""), `**${dollars(totalOf(costs))}**`],
  ];
  const head = ["Agent", "Model", "Start (UTC)", "Took", "Input", "Cache write", "Cache read", "Output", "Cost"];
  return `${table(head, rows)}

Counted from Claude's transcripts at list prices, each message once. Fees for web searches are not in it, nor are the \
small calls that Claude Code makes beside an agent's conversation. The time includes waiting for answers and for child agents.`;
}

function describeCalls(rounds: AskedRound[]): string {
  const calls = callsOf(rounds);
  const sum = (kind: keyof (typeof calls)[number]["tokens"]) =>
    inThousands(calls.reduce((total, { tokens }) => total + tokens[kind], 0));
  const time = duration(rounds.reduce((total, { milliseconds }) => total + milliseconds, 0));
  const tokens = [sum("input"), sum("cacheWritten"), sum("cacheRead"), sum("output")];
  return table(
    ["Calls to Claude", "Took", "Input", "Cache write", "Cache read", "Output", "Cost"],
    [[String(calls.length), time, ...tokens, dollars(totalOf(calls))]],
  );
}

function describeTroubles({ name }: RunAgent, chat: Chat | undefined): string[] {
  if (!chat) return [`The chat of ${escape(name)} was not saved, so its reminders and refused reports are not known`];
  return chat.items.flatMap(({ type, text, name: tool, status, error }) => {
    if (type === "user_message" && text?.includes(REMINDER)) return [`Reminder to ${escape(name)}`];
    if (!tool?.endsWith("deliverer_report") || status !== "failed") return [];
    const { content } = (error ?? {}) as { content?: unknown };
    const why = typeof content === "string" ? content : JSON.stringify(error);
    return [`Refused report of ${escape(name)}: ${escape(why)}`];
  });
}
