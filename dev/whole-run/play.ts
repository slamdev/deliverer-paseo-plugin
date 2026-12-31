import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { endsRun, type StageId, STAGE_NAMES } from "../../shared/stages.ts";
import { followCode } from "./look-at-files.ts";
import { answerRound, type CallCost, type HumanAnswer } from "../made-up-human.ts";
import { costOf, totalOf } from "./cost.ts";
import { followCheck } from "./look-at-pr.ts";
import { followSpec } from "./look-at-spec.ts";
import { type Notes, say } from "./notes.ts";
import { asKept, type RunPage } from "./page.ts";
import { followImplementers, followPage, followTicketAgents, restartPaseo } from "./restart.ts";
import type { Sheet } from "./set-up.ts";
import {
  agentsOf,
  findRound,
  findStarted,
  type OpenRound,
  openRounds,
  roundsBesideWork,
  type RunAgent,
  type StoredRun,
} from "./stored-run.ts";
import type { Throwaway } from "./throwaway.ts";

const LOOK_MS = 500;
// Asking Paseo for permission prompts is also what keeps the throwaway from stopping itself after an idle hour.
const ASK_PASEO_MS = 5_000;
const COUNT_MS = 5_000;
const SIGN_OF_LIFE_MS = 30_000;
const TAKEN_TIMEOUT_MS = 30_000;
// What the agents of a run may cost, without the calls for its answers, and how long after the submit it may take.
const MOST_DOLLARS = 20;
const MOST_MINUTES = 60;

interface Playing {
  throwaway: Throwaway;
  workspaceId: string;
  page: RunPage;
  submittedAt: string;
  sheet: Sheet;
  // Missing if the run is to go to its end.
  until: StageId | undefined;
  notes: Notes;
  // Takes what the human should know of the run although nothing failed.
  tell: (finding: string) => void;
}

interface PermissionPrompt {
  id: string;
  agentId: string;
  name: string;
  description: string;
}

/** Plays the human of a run that was submitted, until the stage has started or to its end. Fails if it can't get there. */
export async function play(playing: Playing): Promise<void> {
  const { throwaway, workspaceId, page, submittedAt, sheet, until, notes, tell } = playing;
  const answered: { questions: { title: string }[]; answers: HumanAnswer[] }[] = [];
  const states = new Map<string, string>();
  const lookAtCode = followCode(notes);
  const lookAtSpec = followSpec(notes);
  const lookAtCheck = followCheck(page, notes);
  // The answers of each round that Claude was asked for, by the round's id.
  const prepared = new Map<string, { answers: HumanAnswer[]; picture: string; isPictured: boolean }>();
  const areTwoImplementersAtWork = followImplementers();
  const findRoundsToLeaveOpen = followTicketAgents();
  let isRestartDue = until === undefined;
  let severalOpen = "";
  let lookAtPage: ReturnType<typeof followPage> | undefined;
  let askedPaseoAt = 0;
  let countedAt = 0;
  let saidAt = Date.now();

  function read(): StoredRun {
    const run = throwaway.readRun(workspaceId);
    if (!run) throw new Error("The plugin has stored no run");
    return run;
  }

  async function waitUntil(isTaken: () => boolean | Promise<boolean>, what: string): Promise<void> {
    const givesUp = Date.now() + TAKEN_TIMEOUT_MS;
    while (!(await isTaken())) {
      if (Date.now() > givesUp) throw new Error(`${what} did not arrive`);
      await sleep(LOOK_MS);
    }
  }

  function sayWhatIsNew(agents: RunAgent[]): void {
    for (const { id, name, state } of agents) {
      if (states.get(id) === state) continue;
      states.set(id, state);
      say(`${name} ${state}`);
      saidAt = Date.now();
    }
    if (Date.now() - saidAt < SIGN_OF_LIFE_MS) return;
    saidAt = Date.now();
    const atWork = agents.filter(({ inTurn }) => inTurn).map(({ name }) => name);
    const written = throwaway.lastWrittenAt();
    const ago =
      written === undefined ? "has not written yet" : `last wrote ${Math.round((saidAt - written) / 1000)} s ago`;
    say(`… ${atWork.length > 0 ? `still at work: ${atWork.join(", ")}` : "no agent is in a turn"}. Claude ${ago}`);
  }

  function sayIfSeveral(open: OpenRound[]): void {
    const names = open.map(({ name }) => name).join(", ");
    if (names === severalOpen) return;
    severalOpen = names;
    if (open.length > 1) say(`${open.length} question rounds are open at once: ${names}`);
  }

  async function prepare({ name, round: { id, questions } }: OpenRound): Promise<void> {
    const calls: CallCost[] = [];
    const askedAt = Date.now();
    // The report counts the rounds in this order too.
    const picture = `round-${prepared.size + 1}`;
    let answers: HumanAnswer[] | undefined;
    try {
      const onCost = (cost: CallCost) => calls.push(cost);
      const round = { sheet: sheet.text, questions, earlier: answered, onCost };
      answers = await withinLimits((signal) => answerRound({ ...round, signal }));
    } finally {
      notes.round({ agent: name, id, questions, answers, calls, milliseconds: Date.now() - askedAt });
    }
    say(`The answers to ${name}, for $${totalOf(calls).toFixed(3)}`);
    for (const [index, { pick, text, source }] of answers.entries()) {
      say(
        `  ${questions[index]?.title}: ${[pick.join(", "), text].filter(Boolean).join(" - ")}  (sheet: ${source.replaceAll(/\s+/g, " ")})`,
      );
    }
    prepared.set(id, { answers, picture, isPictured: false });
    answered.push({ questions, answers });
  }

  // Types that many answers of a round, and waits until the stored run has them. Fails if they went anywhere else.
  async function fillIn(open: OpenRound, count: number): Promise<void> {
    const { id, questions } = open.round;
    const own = prepared.get(id)!;
    const answers = own.answers.slice(0, count);
    await page.showRound(open, questions);
    if (!own.isPictured) await page.tryPicture(`${own.picture}-asked`);
    own.isPictured = true;
    await page.fillIn(questions, answers);
    const wanted = answers.map((one, index) => asKept(questions[index]!, one));
    await waitUntil(
      () => isDeepStrictEqual(findRound(read(), id)?.answers.slice(0, count), wanted),
      `What was typed for ${open.name}`,
    );
  }

  // Returns whether the round was still open to the end of it. An agent can ask anew while its questions are open.
  async function whileOpen({ name, round: { id } }: OpenRound, act: () => Promise<void>): Promise<boolean> {
    const isOpen = () => openRounds(read()).some(({ round }) => round.id === id);
    try {
      if (isOpen()) {
        await act();
        return true;
      }
    } catch (error) {
      if (isOpen()) throw error;
    }
    say(`${name} has taken its questions back`);
    return false;
  }

  async function answer(open: OpenRound): Promise<void> {
    const { name, round } = open;
    if (!prepared.has(round.id)) await prepare(open);
    const isAnswered = await whileOpen(open, async () => {
      await fillIn(open, round.questions.length);
      await page.review();
      await page.tryPicture(`${prepared.get(round.id)!.picture}-answered`);
      await page.sendAnswers(round.id);
      await waitUntil(() => findRound(read(), round.id)?.sent === true, `The answers to ${name}`);
    });
    if (isAnswered) say(`Sent to ${name}`);
  }

  // Returns whether Paseo was restarted.
  async function restartIfTime(run: StoredRun): Promise<boolean> {
    const restarting = { throwaway, page, read, notes };
    if (areTwoImplementersAtWork(run)) {
      await restartPaseo(restarting);
      return true;
    }
    const open = findRoundsToLeaveOpen(run).find(({ round }) => prepared.has(round.id));
    if (!open) return false;
    const { name, round } = open;
    if (!(await whileOpen(open, () => fillIn(open, 1)))) return false;
    say(`Typed a draft for ${name}`);
    // The other agent's turn can have ended by now.
    if (!findRoundsToLeaveOpen(read()).some((one) => one.round.id === round.id)) return false;
    await restartPaseo({ ...restarting, open });
    return true;
  }

  const readPrompts = () => throwaway.cli<PermissionPrompt[]>("permit", "ls");

  async function allow({ id, agentId, name: tool, description }: PermissionPrompt, agents: RunAgent[]): Promise<void> {
    const agent = agents.find((one) => one.id === agentId);
    if (!agent) throw new Error(`An agent outside the run asks for permission: ${tool}, ${description}`);
    say(`${agent.name} asks for permission: ${tool}, ${description}`);
    notes.prompt({ agent: agent.name, tool, description });
    await page.allow(agent);
    await waitUntil(
      async () => !(await readPrompts()).some((prompt) => prompt.id === id),
      `The permission for ${agent.name}`,
    );
  }

  function checkLimits(): void {
    if (Date.now() - Date.parse(submittedAt) >= MOST_MINUTES * 60_000) {
      throw new Error(`The run was stopped ${MOST_MINUTES} minutes after its submit`);
    }
    const dollars = costOf(throwaway.readCosts());
    if (dollars < MOST_DOLLARS) return;
    throw new Error(`The run was stopped at $${MOST_DOLLARS}. Its agents have cost $${dollars.toFixed(2)}`);
  }

  // For what takes long while other agents go on working.
  async function withinLimits<Result>(act: (signal: AbortSignal) => Promise<Result>): Promise<Result> {
    const limit = new AbortController();
    const checking = setInterval(() => {
      try {
        checkLimits();
      } catch (error) {
        limit.abort(error);
      }
    }, COUNT_MS);
    try {
      return await act(limit.signal);
    } finally {
      clearInterval(checking);
    }
  }

  for (;;) {
    const run = read();
    const agents = agentsOf(run);
    sayWhatIsNew(agents);
    await lookAtCode(run);
    await lookAtSpec(run);

    const failed = agents.find(({ failure }) => failure !== undefined);
    if (failed) throw new Error(`"${failed.name}" has failed: ${failed.failure}`);
    const reached = until && findStarted(run, until);
    if (reached !== undefined) {
      say(`${reached} has started, so the run ends here`);
      return;
    }
    await lookAtCheck(run);
    await lookAtPage?.(run);
    const last = run.agents.find(endsRun);
    if (last) {
      const name = STAGE_NAMES[last.stage];
      // For the last screenshot, too.
      const isShown = async () => (await page.readOutline()).includes(`${name}, finished`);
      await waitUntil(isShown, "The end of the run").catch(() =>
        tell(`The page did not show that ${name} has finished, although the stored run says so`),
      );
      return;
    }
    if (isRestartDue && (await restartIfTime(run))) {
      isRestartDue = false;
      lookAtPage = followPage(page, tell);
      continue;
    }

    if (Date.now() - countedAt >= COUNT_MS) {
      countedAt = Date.now();
      checkLimits();
    }

    const open = openRounds(run);
    sayIfSeveral(open);
    const held = isRestartDue ? roundsBesideWork(run).map(({ round }) => round.id) : [];
    const answerable = open.find(({ round }) => !held.includes(round.id));
    const unprepared = open.find(({ round }) => !prepared.has(round.id));
    if (answerable) {
      await answer(answerable);
    } else if (unprepared) {
      say(`Holding back the answers to ${unprepared.name}, because another ticket agent is in a turn`);
      await prepare(unprepared);
    } else if (Date.now() - askedPaseoAt >= ASK_PASEO_MS) {
      askedPaseoAt = Date.now();
      const [prompt] = await readPrompts();
      if (prompt) await allow(prompt, agents);
    }
    await sleep(LOOK_MS);
  }
}
