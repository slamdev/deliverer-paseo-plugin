import { z } from "zod";
import { ticketTypeSchema } from "../../shared/run";
import { ISSUE, issue, type Reference } from "../references";
import type { Report } from "../run-store";

const ticket = z
  .object({
    reference: z.string().describe(`The ticket: ${ISSUE}`),
    title: z.string().trim().min(1).describe("Its title, without its number."),
    type: ticketTypeSchema,
    withoutUser: z.boolean().optional().describe("Only for a task: whether an agent can do it without the user."),
  })
  .refine(({ type, withoutUser }) => type !== "task" || withoutUser !== undefined, {
    message: "Say with `withoutUser` whether an agent can do this task without the user.",
  });

// How the agents of a map report the tickets that can be worked now.
export const workable = z
  .array(ticket)
  .describe("Every ticket of the map that can be worked now. Empty if there is none.");

export const workableReferences = ({ workable: tickets = [] }: Report): Reference[] =>
  tickets.flatMap(({ reference }) => issue(reference));
