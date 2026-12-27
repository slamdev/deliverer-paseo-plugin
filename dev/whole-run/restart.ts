import { setTimeout as sleep } from "node:timers/promises";
import { reasonOf } from "../../shared/reason-of.ts";
import { type Notes, say } from "./notes.ts";
import type { RunPage } from "./page.ts";
import type { Restart } from "./saved-evidence.ts";
import {
  agentsOf,
  findRound,
  type OpenRound,
  roundsBesideWork,
  type StoredRound,
  type StoredRun,
  ticketAgents,
} from "./stored-run.ts";
import type { Throwaway } from "./throwaway.ts";

// So that the restart cuts off work, and not a turn that has just begun.
const AT_WORK_MS = 8_000;
// Paseo stops about 2 seconds after the command to restart it.
const STOP_TIMEOUT_MS = 30_000;
const SETTLE_MS = 5_000;
const LOOK_MS = 2_000;
const LOST_MS = 30_000;

// Returns what tells which of these agents have been in a turn for some seconds.
function followTurns(): (agents: { id: string; inTurn: boolean }[]) => string[] {
  const since = new Map<string, number>();
  return (agents) => {
    const now = Date.now();
    for (const { id, inTurn } of agents) {
      if (!inTurn) since.delete(id);
      else if (!since.has(id)) since.set(id, now);
    }
    return [...since].filter(([, began]) => now - began >= AT_WORK_MS).map(([id]) => id);
  };
}

/** Returns what tells whether two implementers have been in a turn for some seconds. */
export function followImplementers(): (run: StoredRun) => boolean {
  const findAtWork = followTurns();
  return ({ agents }) =>
    findAtWork(agents.flatMap(({ stage, children }) => (stage === "implement" ? children : []))).length >= 2;
}

/**
 * Returns what finds the open rounds of ticket agents whose own turn is over, while another ticket agent has been in a
 * turn for some seconds.
 */
export function followTicketAgents(): (run: StoredRun) => OpenRound[] {
  const findAtWork = followTurns();
  return (run) => {
    // Also without an open round, because this is how it learns when a turn began.
    const atWork = findAtWork(ticketAgents(run));
    return roundsBesideWork(run).filter(({ agentId, inTurn }) => !inTurn && atWork.some((id) => id !== agentId));
  };
}

interface Restarting {
  throwaway: Throwaway;
  page: RunPage;
  read: () => StoredRun;
  notes: Notes;
  // The one that has a draft answer. With it, Paseo continues the agents that this cuts off, and without it the plugin.
  open?: OpenRound;
}

const stateOf = ({ id, sent, answers }: StoredRound) => ({ id, sent, answers });

/** Restarts Paseo, leaves the page alone, and looks whether the open round is there again. */
export async function restartPaseo({ throwaway, page, read, notes, open }: Restarting): Promise<void> {
  const isUp = () =>
    fetch(`${throwaway.url()}/api/health`, { signal: AbortSignal.timeout(1_000) }).then(
      ({ ok }) => ok,
      () => false,
    );
  // A turn can still begin or end between the command and the stop, so only the last state before the stop counts.
  async function readUntilStop(): Promise<{ at: string; run: StoredRun }> {
    const givesUp = Date.now() + STOP_TIMEOUT_MS;
    let last = { at: new Date().toISOString(), run: read() };
    while (Date.now() < givesUp) {
      const next = { at: new Date().toISOString(), run: read() };
      if (!(await isUp())) return last;
      last = next;
      await sleep(50);
    }
    throw new Error("Paseo was not seen to stop for its restart");
  }

  await page.tryPicture("restart-before");
  say("Restarting Paseo");
  const [{ at, run }] = await Promise.all([readUntilStop(), throwaway.dev("restart", ...(open ? ["--resume"] : []))]);
  const cutOff = agentsOf(run).filter(({ inTurn }) => inTurn);
  say(`Paseo is back. The restart cut off: ${cutOff.map(({ name }) => name).join(", ") || "no agent"}`);
  await sleep(SETTLE_MS);

  const before = open && findRound(run, open.round.id);
  let openRound: Restart["openRound"];
  if (open && before) {
    const { agentId, round } = open;
    const shown = await page
      .showRound(open, round.questions)
      .then(() => page.readFirstAnswer(round.questions))
      .catch((error: unknown) => {
        say(`The page does not show the open round of ${open.name}: ${reasonOf(error)}`);
        return null;
      });
    const after = findRound(read(), round.id);
    openRound = { agentId, before: stateOf(before), after: after ? stateOf(after) : null, shown };
  }
  notes.restart({ at, cutOff: cutOff.map(({ id }) => id), openRound });
  await page.tryPicture("restart-after");
}

/** Returns what looks whether the page follows the run again after a restart. Tells it once if the page does not. */
export function followPage(page: RunPage, tell: (finding: string) => void): (run: StoredRun) => Promise<void> {
  let lookedAt = 0;
  let lostSince: number | undefined;
  let isTold = false;
  return async (run) => {
    const now = Date.now();
    if (isTold || now - lookedAt < LOOK_MS) return;
    lookedAt = now;
    const shown = await page.readOutline();
    // A page that stands still lacks the agents that have started since.
    const missing = agentsOf(run).filter(
      ({ buttons }) => !shown.some((label) => buttons.some((button) => label.startsWith(`${button}, `))),
    );
    if (missing.length === 0) {
      lostSince = undefined;
      return;
    }
    lostSince ??= now;
    if (now - lostSince < LOST_MS) return;
    isTold = true;
    const names = missing.map(({ name }) => name).join(", ");
    tell(
      `After the restart the page did not follow the run by itself. For ${LOST_MS / 1000} seconds it lacked: ${names}`,
    );
  };
}
