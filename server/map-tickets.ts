import type { PaseoAgents } from "./paseo-agents";
import type { Report, StoredAgent, StoredRun, StoredTicket } from "./run-store";
import { readState } from "./states";

type Workable = NonNullable<Report["workable"]>[number];

const NEEDS_HUMAN: Record<Workable["type"], (ticket: Workable) => boolean> = {
  grilling: () => true,
  prototype: () => true,
  research: () => false,
  task: ({ withoutUser }) => !withoutUser,
};

// A ticket is being worked until it is reported, also while its agent waits for an answer.
const isWorking = ({ ticket, report }: StoredAgent) => ticket !== undefined && report === undefined;

// Lets the tickets that a finished agent has reported wait for their start, except those that already wait or are being
// worked. One that was closed or handed back before waits again.
export function queueTickets(run: StoredRun, { ticket: own, report }: StoredAgent): void {
  const waiting = (run.waitingTickets ??= []);
  const known = [...waiting, ...run.agents.filter(isWorking).map(({ ticket }) => ticket)];
  // Its own ticket would go round in circles if the agent that hands it back could start it again.
  const references = new Set([own, ...known].map((ticket) => ticket?.reference));
  for (const ticket of report?.workable ?? []) {
    const { reference, title, type } = ticket;
    if (references.has(reference)) continue;
    references.add(reference);
    waiting.push({ reference, title, type, needsHuman: NEEDS_HUMAN[type](ticket) });
  }
}

interface HandedBack {
  reference: string;
  title: string;
  reason: string;
}

// The tickets that were handed back before this agent started, except those that another agent has closed since.
export function listHandedBack({ agents }: StoredRun, { id }: StoredAgent): HandedBack[] {
  const last = new Map<string, HandedBack | null>();
  for (const { ticket, report } of agents.slice(
    0,
    agents.findIndex((agent) => agent.id === id),
  )) {
    if (!ticket || !report) continue;
    const { reference, title } = ticket;
    const { outcome, reason = "" } = report;
    last.set(reference, outcome === "handed back" ? { reference, title, reason } : null);
  }
  return [...last.values()].filter((ticket) => ticket !== null);
}

// Whether none of the map's tickets is waiting, being worked or failed, so that somebody has to read the whole map. An
// agent that has failed has not finished.
export function needsMapAgent({ waitingTickets = [], agents }: StoredRun): boolean {
  const last = agents.at(-1);
  const isOnMap = last?.stage === "workTheMap" || last?.report?.map !== undefined;
  return isOnMap && waitingTickets.length === 0 && agents.every(({ finished }) => finished);
}

// The waiting tickets that can start now. `cap` is how many that need the human may be worked at the same time.
export function startableTickets(run: StoredRun, cap: number, agents: PaseoAgents): StoredTicket[] {
  const { waitingTickets = [] } = run;
  const working = run.agents.filter(isWorking);
  if (working.some((agent) => readState(agent, agents).state === "failed")) return [];
  let room = cap - working.filter(({ ticket }) => ticket?.needsHuman).length;
  return waitingTickets.filter(({ needsHuman }) => !needsHuman || room-- > 0);
}
