import type { PaseoAgents } from "./paseo-agents";
import { normalIssue } from "./references";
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
// worked. One that was closed or handed back before waits again, unless it was closed after the report.
export function queueTickets(run: StoredRun, { ticket: own, report, closedSince }: StoredAgent): void {
  if (isMapComplete(run)) return;
  const waiting = (run.waitingTickets ??= []);
  const known = [...waiting, ...run.agents.filter(isWorking).map(({ ticket }) => ticket)];
  // Its own ticket would go round in circles if the agent that hands it back could start it again.
  const references = new Set([...[own, ...known].map((ticket) => ticket?.reference), ...(closedSince ?? [])]);
  for (const ticket of report?.workable ?? []) {
    const { title, type } = ticket;
    const reference = normalIssue(ticket.reference);
    if (references.has(reference)) continue;
    references.add(reference);
    waiting.push({ reference, title, type, needsHuman: NEEDS_HUMAN[type](ticket) });
  }
}

// Lets a ticket that was closed wait no longer, nor again because of an earlier report whose agent is still in its turn.
export function closeTicket(run: StoredRun, reference: string): void {
  run.waitingTickets = run.waitingTickets?.filter((ticket) => ticket.reference !== reference);
  for (const agent of run.agents) {
    if (agent.finished || !agent.report?.workable?.some((ticket) => normalIssue(ticket.reference) === reference))
      continue;
    agent.closedSince = [...(agent.closedSince ?? []), reference];
  }
}

interface HandedBack {
  reference: string;
  title: string;
  reason: string;
}

// The tickets that were handed back to this map agent, except those that another agent has closed since. Those before the
// last report of a map agent are left out, because that one has settled them with the human.
export function listHandedBack({ agents }: StoredRun, { id }: StoredAgent): HandedBack[] {
  const earlier = agents.slice(
    0,
    agents.findIndex((agent) => agent.id === id),
  );
  const last = new Map<string, HandedBack | null>();
  for (const { ticket, report } of earlier) {
    if (!report) continue;
    if (!ticket) {
      last.clear();
      continue;
    }
    const { reference, title } = ticket;
    const { outcome, reason = "" } = report;
    last.set(reference, outcome === "handed back" ? { reference, title, reason } : null);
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
