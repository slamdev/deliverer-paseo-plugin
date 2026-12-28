import { z } from "zod";
import { childAgentValues } from "../agent-config";
import { handedOn, type StoredAgent } from "../run-store";
import { normalIssue } from "../references";
import { mapInput } from "./inputs";
import { workable, workableReferences } from "./workable";
import type { Input, Stage } from "./index";

function ticketOf({ id, ticket }: StoredAgent) {
  if (!ticket) throw new Error(`Agent ${id} works on no ticket`);
  return ticket;
}

export const ticketAgent: Stage = {
  row: "mapTicket",
  skill: "wayfinder",
  startedWith(run, agent) {
    const { reference, title } = ticketOf(agent);
    return `${reference}: ${title}\n${handedOn(run, "map")}`;
  },
  inputs(run, agent) {
    const correct: Input["correct"] = (_, { ticket }, value) => {
      if (ticket) ticket.reference = normalIssue(value);
    };
    return [{ id: "ticket", label: "Ticket", kind: "issue", value: ticketOf(agent).reference, correct }, mapInput(run)];
  },
  text: "stages/ticket-agent",
  values(run, rows, agent) {
    const { reference, title } = ticketOf(agent);
    return { map: handedOn(run, "map"), reference, title, ...childAgentValues(rows) };
  },
  report: {
    fields: z
      .object({
        outcome: z
          .enum(["closed", "handed back"])
          .describe("`closed` when your ticket is answered or ruled out of scope, otherwise `handed back`."),
        reason: z.string().trim().min(1).optional().describe("Why you hand your ticket back."),
        workable,
      })
      .refine(({ outcome, reason }) => outcome === "closed" || reason !== undefined, {
        message: "Give the `reason` why you hand your ticket back.",
      }),
    references: workableReferences,
  },
};
