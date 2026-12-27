import { z } from "zod";
import { RUN } from "../../shared/first-prompt";
import { handedOn, type StoredAgent } from "../run-store";
import { mapInput } from "./inputs";
import { COMMIT, PLAN, REPORT, SKILLS, childAgents, TRACKER_LATER, USER, WORKABLE } from "./texts";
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
      if (ticket) ticket.reference = value;
    };
    return [{ id: "ticket", label: "Ticket", kind: "issue", value: ticketOf(agent).reference, correct }, mapInput(run)];
  },
  suffix(run, rows, agent) {
    const { reference, title } = ticketOf(agent);
    return `${RUN}

${PLAN}

## Your ticket

Work through the map ${handedOn(run, "map")}, with this ticket: ${reference} (${title}). Other agents work on other tickets of this map at the same time, in this same worktree.

${USER}

${TRACKER_LATER}

${SKILLS}

${childAgents(rows.children)}

## Where this run differs from the skill

- **"never resolve more than one ticket per session, with the exception of research tickets"**: you work exactly this one ticket, also when it is a research ticket.
- **Before you claim it**, check that it is still open, unblocked and unclaimed. If it is not, change nothing and report it as handed back.
- **"Resolved by a subagent that calls the Skill tool with "research""**: for a research ticket, you are that agent, and also the background agent that the \`research\` skill speaks of. Load the skill and do the reading yourself.
- **Throwaway branches**: research and prototypes go on a branch of their own, in a separate git worktree in a temporary directory. Push that branch if the repository has a remote, link it from the ticket, open no PR, and remove the worktree afterwards.
- **The map's body**: fetch it again right before each edit and change only your own lines.
- **If other work has to come first**, create a ticket for it, mark yours as blocked by it, give up your claim and hand yours back.

${COMMIT}

## Reporting

Keep this order, because another agent may close a ticket at the same moment: commit, close your ticket, bring the map up to date, then look up which tickets are workable now, then report.

- \`outcome\`: \`closed\` when the ticket is answered or ruled out of scope, otherwise \`handed back\` with the \`reason\`
- \`workable\`: every ticket of the map that can be worked now, not only those you unblocked

${WORKABLE}

${REPORT}`;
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
