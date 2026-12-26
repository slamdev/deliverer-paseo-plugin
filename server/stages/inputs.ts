import { handedOn, type StoredRun } from "../run-store";
import type { Input } from "./index";

const inField = (run: StoredRun, field: "briefing" | "map" | "spec", label: string): Input => ({
  id: field,
  label,
  kind: "issue",
  value: handedOn(run, field),
  correct: (_, agent, value) => {
    agent.corrected = { ...agent.corrected, [field]: value };
  },
});

export const briefingInput = (run: StoredRun) => inField(run, "briefing", "Briefing");
export const mapInput = (run: StoredRun) => inField(run, "map", "Map");
export const specInput = (run: StoredRun) => inField(run, "spec", "Spec");

export const ticketInputs = (run: StoredRun): Input[] =>
  handedOn(run, "tickets").map(({ reference, title }, index) => ({
    id: `tickets.${index}`,
    label: `Ticket: ${title}`,
    kind: "issue",
    value: reference,
    correct: (current, agent, value) => {
      const tickets = handedOn(current, "tickets").map((ticket, at) =>
        at === index ? { ...ticket, reference: value } : ticket,
      );
      agent.corrected = { ...agent.corrected, tickets };
    },
  }));
