import { setTimeout as sleep } from "node:timers/promises";
import { type StageId, STAGE_NAMES } from "../../shared/stages.ts";
import { followCode } from "./look-at-files.ts";
import { answerRound, type CallCost, type HumanAnswer } from "../made-up-human.ts";
import { totalOf } from "./cost.ts";
import { followCheck } from "./look-at-pr.ts";
import { type Notes, say } from "./notes.ts";
import type { RunPage } from "./page.ts";
import { followImplementers, followPage, restartPaseo } from "./restart.ts";
import type { Sheet } from "./set-up.ts";
import {
  agentsOf,
  findRound,
  findStarted,
  isFinished,
  openRounds,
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
const MOST_DOLLARS = 15;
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
  const lookAtCheck = followCheck(page, notes);
  // Missing if there is no restart any more.
  let isTimeToRestart = until === undefined ? followImplementers() : undefined;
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

  async function answer({ name, round }: ReturnType<typeof openRounds>[number]): Promise<void> {
    const { id, questions } = round;
    const calls: CallCost[] = [];
    const askedAt = Date.now();
    let answers: HumanAnswer[] | undefined;
    try {
      const onCost = (cost: CallCost) => calls.push(cost);
      answers = await answerRound({ sheet: sheet.text, questions, earlier: answered, onCost });
    } finally {
      notes.round({ agent: name, id, questions, answers, calls, milliseconds: Date.now() - askedAt });
    }
    for (const [index, { pick, text, source }] of answers.entries()) {
      say(
        `  ${questions[index]?.title}: ${[pick.join(", "), text].filter(Boolean).join(" - ")}  (sheet: ${source.replaceAll(/\s+/g, " ")})`,
      );
    }
    await page.answer(name, questions, answers, `round-${answered.length + 1}`);
    await waitUntil(() => findRound(read(), id)?.sent === true, `The answers to ${name}`);
    answered.push({ questions, answers });
    say(`  Sent to ${name}. Asking Claude for them cost $${totalOf(calls).toFixed(3)}`);
  }

  const readPrompts = () => throwaway.cli<PermissionPrompt[]>("permit", "ls");

  async function allow({ id, agentId, name: tool, description }: PermissionPrompt, agents: RunAgent[]): Promise<void> {
    const agent = agents.find((one) => one.id === agentId)?.name;
    if (agent === undefined) throw new Error(`An agent outside the run asks for permission: ${tool}, ${description}`);
    say(`${agent} asks for permission: ${tool}, ${description}`);
    notes.prompt({ agent, tool, description });
    await page.allow(agent);
    await waitUntil(
      async () => !(await readPrompts()).some((prompt) => prompt.id === id),
      `The permission for ${agent}`,
    );
  }

  function checkLimits(): void {
    if (Date.now() - Date.parse(submittedAt) >= MOST_MINUTES * 60_000) {
      throw new Error(`The run was stopped ${MOST_MINUTES} minutes after its submit`);
    }
    const dollars = totalOf(throwaway.readCosts());
    if (dollars < MOST_DOLLARS) return;
    throw new Error(`The run was stopped at $${MOST_DOLLARS}. Its agents have cost $${dollars.toFixed(2)}`);
  }

  for (;;) {
    const run = read();
    const agents = agentsOf(run);
    sayWhatIsNew(agents);
    await lookAtCode(run);

    const failed = agents.find(({ failure }) => failure !== undefined);
    if (failed) throw new Error(`"${failed.name}" has failed: ${failed.failure}`);
    const reached = until && findStarted(run, until);
    if (reached !== undefined) {
      say(`${reached} has started, so the run ends here`);
      return;
    }
    await lookAtCheck(run);
    await lookAtPage?.(run);
    if (isFinished(run)) {
      // For the last screenshot, too.
      const isShown = async () => (await page.readOutline()).includes(`${STAGE_NAMES.pr}, finished`);
      await waitUntil(isShown, "The end of the run").catch(() =>
        tell("The page did not show that PR has finished, although the stored run says so"),
      );
      return;
    }
    if (isTimeToRestart?.(run)) {
      isTimeToRestart = undefined;
      await restartPaseo({ throwaway, page, read, notes });
      lookAtPage = followPage(page, tell);
      continue;
    }

    if (Date.now() - countedAt >= COUNT_MS) {
      countedAt = Date.now();
      checkLimits();
    }

    const [open] = openRounds(run);
    if (open) {
      await answer(open);
    } else if (Date.now() - askedPaseoAt >= ASK_PASEO_MS) {
      askedPaseoAt = Date.now();
      const [prompt] = await readPrompts();
      if (prompt) await allow(prompt, agents);
    }
    await sleep(LOOK_MS);
  }
}
