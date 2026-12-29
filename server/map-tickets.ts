import type { PaseoAgents } from "./paseo-agents";
import { issueKey } from "./references";
import {
  isLeftOut,
  isMapComplete,
  type Report,
  type StoredAgent,
  type StoredRun,
  type StoredTicket,
} from "./run-store";
import { readState } from "./states";

type Workable = NonNullable<Report["workable"]>[number];

const NEEDS_HUMAN: Record<Workable["type"], (ticket: Workable) => boolean> = {
  grilling: () => true,
  prototype: () => true,
  research: () => false,
  task: ({ withoutUser }) => !withoutUser,
};

// A ticket is being worked until it is reported, also while its agent waits for an answer.
const isWorking = ({ ticket, report, dismissed }: StoredAgent) =>
  ticket !== undefined && report === undefined && !dismissed;

// Lets the tickets that a finished agent has reported wait for their start, except those that already wait or are being
// worked. One that was closed or handed back before waits again, unless that happened after the report.
export function queueTickets(run: StoredRun, { ticket: own, report, closedSince = [] }: StoredAgent): void {
  if (isMapComplete(run)) return;
  const waiting = (run.waitingTickets ??= []);
  const known = [...waiting, ...run.agents.filter(isWorking).flatMap(({ ticket }) => ticket ?? [])];
  // Tickets would go round in circles if an agent that hands its own back could start that or another such one again. They
  // wait for the map agent, which asks the human about them.
  const handedBack = report?.outcome === "handed back" ? handedBackBy(run.agents) : [];
  const taken = [...(own ? [own] : []), ...known, ...handedBack].map(({ reference }) => reference);
  const keys = new Set([...taken, ...closedSince].map(issueKey));
  for (const ticket of report?.workable ?? []) {
    const { reference, title, type } = ticket;
    const key = issueKey(reference);
    if (keys.has(key)) continue;
    keys.add(key);
    waiting.push({ reference, title, type, needsHuman: NEEDS_HUMAN[type](ticket) });
  }
}

// Lets a ticket that was closed or handed back wait no longer, nor again because of an earlier report whose agent is still
// in its turn.
export function endTicket(run: StoredRun, reference: string): void {
  const isIt = (ticket: { reference: string }) => issueKey(ticket.reference) === issueKey(reference);
  run.waitingTickets = run.waitingTickets?.filter((ticket) => !isIt(ticket));
  for (const agent of run.agents) {
    if (agent.finished || !agent.report?.workable?.some(isIt)) continue;
    agent.closedSince = [...(agent.closedSince ?? []), reference];
  }
}

interface HandedBack {
  reference: string;
  title: string;
  reason: string;
}

// The tickets that were handed back to this map agent.
export const listHandedBack = ({ agents }: StoredRun, { id }: StoredAgent): HandedBack[] =>
  handedBackBy(
    agents.slice(
      0,
      agents.findIndex((agent) => agent.id === id),
    ),
  );

// The tickets that these agents have handed back, except those that another one has closed since. Those before the last
// report of a map agent are left out, because that one has settled them with the human.
function handedBackBy(agents: StoredAgent[]): HandedBack[] {
  const last = new Map<string, HandedBack | null>();
  for (const { ticket, report } of agents) {
    if (!report) continue;
    if (!ticket) {
      last.clear();
      continue;
    }
    const { reference, title } = ticket;
    const { outcome, reason = "" } = report;
    last.set(issueKey(reference), outcome === "handed back" ? { reference, title, reason } : null);
  }
  return [...last.values()].filter((entry) => entry !== null);
}

// Whether none of the map's tickets is waiting, being worked or failed, so that somebody has to read the whole map. An
// agent that has failed has not finished.
export function needsMapAgent({ waitingTickets = [], agents }: StoredRun): boolean {
  const last = agents.at(-1);
  const isOnMap = last?.stage === "workTheMap" || last?.report?.map !== undefined;
  return isOnMap && waitingTickets.length === 0 && agents.every((agent) => agent.finished || isLeftOut(agent));
}

// The waiting tickets that can start now. `cap` is how many that need the human may be worked at the same time.
export function startableTickets(run: StoredRun, cap: number, agents: PaseoAgents): StoredTicket[] {
  const { waitingTickets = [] } = run;
  const working = run.agents.filter(isWorking);
  if (working.some((agent) => readState(run, agent, agents).state === "failed")) return [];
  let room = cap - working.filter(({ ticket }) => ticket?.needsHuman).length;
  return waitingTickets.filter(({ needsHuman }) => !needsHuman || room-- > 0);
}
