import { setTimeout as sleep } from "node:timers/promises";
import type { StageId } from "../../shared/stages.ts";
import { answerRound, type HumanAnswer } from "../made-up-human.ts";
import { followCode } from "./look-at-files.ts";
import { type Notes, say } from "./notes.ts";
import type { RunPage } from "./page.ts";
import type { Sheet } from "./set-up.ts";
import { agentsOf, findRound, findStarted, openRounds, type RunAgent, type StoredRun } from "./stored-run.ts";
import type { Throwaway } from "./throwaway.ts";

const LOOK_MS = 500;
// Asking Paseo for permission prompts is also what keeps the throwaway from stopping itself after an idle hour.
const ASK_PASEO_MS = 5_000;
const SIGN_OF_LIFE_MS = 30_000;
const TAKEN_TIMEOUT_MS = 30_000;

interface Playing {
  throwaway: Throwaway;
  workspaceId: string;
  page: RunPage;
  sheet: Sheet;
  until: StageId;
  notes: Notes;
}

interface PermissionPrompt {
  id: string;
  agentId: string;
  name: string;
  description: string;
}

/** Plays the human of a run that was submitted, until the stage has started. Fails if the run can't get there. */
export async function play({ throwaway, workspaceId, page, sheet, until, notes }: Playing): Promise<void> {
  const answered: { questions: { title: string }[]; answers: HumanAnswer[] }[] = [];
  const states = new Map<string, string>();
  const lookAtCode = followCode(notes);
  let askedPaseoAt = 0;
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
    const { questions } = round;
    let cost = 0;
    const answers = await answerRound({
      sheet: sheet.text,
      questions,
      earlier: answered,
      onCost: (dollars) => (cost += dollars),
    });
    for (const [index, { pick, text, source }] of answers.entries()) {
      say(
        `  ${questions[index]?.title}: ${[pick.join(", "), text].filter(Boolean).join(" - ")}  (sheet: ${source.replaceAll(/\s+/g, " ")})`,
      );
    }
    await page.answer(name, questions, answers);
    await waitUntil(() => findRound(read(), round.id)?.sent === true, `The answers to ${name}`);
    answered.push({ questions, answers });
    say(`  Sent to ${name}. Asking Claude for them cost $${cost.toFixed(3)}`);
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

  for (;;) {
    const run = read();
    const agents = agentsOf(run);
    sayWhatIsNew(agents);
    await lookAtCode(run);

    const failed = agents.find(({ failure }) => failure !== undefined);
    if (failed) throw new Error(`"${failed.name}" has failed: ${failed.failure}`);
    const reached = findStarted(run, until);
    if (reached !== undefined) {
      say(`${reached} has started, so the run ends here`);
      return;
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
