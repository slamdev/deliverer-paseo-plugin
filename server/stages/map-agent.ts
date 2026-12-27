import { z } from "zod";
import { RUN } from "../../shared/first-prompt";
import { listHandedBack } from "../map-tickets";
import { handedOn, type StoredAgent, type StoredRun } from "../run-store";
import { mapInput } from "./inputs";
import { COMMIT, PLAN, REPORT, SKILLS, childAgents, TRACKER_LATER, USER, WORKABLE } from "./texts";
import { workable, workableReferences } from "./workable";
import type { Stage } from "./index";

function describeHandedBack(run: StoredRun, agent: StoredAgent): string {
  const lines = listHandedBack(run, agent).map(
    ({ reference, title, reason }) => `- ${reference} (${title}): ${reason}`,
  );
  return lines.length > 0 ? `\n\n${lines.join("\n")}` : " none";
}

export const mapAgent: Stage = {
  row: "mapTicket",
  skill: "wayfinder",
  startedWith(run, agent) {
    const tickets = listHandedBack(run, agent).map(({ reference, title }) => `Handed back: ${reference}: ${title}`);
    return [handedOn(run, "map"), ...tickets].join("\n");
  },
  // Not those that were handed back: what is wrong with them, this agent settles with the human.
  inputs: (run) => [mapInput(run)],
  suffix: (run, rows, agent) => `${RUN}

${PLAN}

## Your task

Read the whole map ${handedOn(run, "map")}, with every ticket under it, and decide with the user whether it is complete. No other agent of this run is working on it now.

Tickets that were handed back:${describeHandedBack(run, agent)}

${USER}

${TRACKER_LATER}

${SKILLS}

${childAgents(rows.children)}

## Where this run differs from the skill

**"A ticket is optional: without one, you pick the next decision"**: you have no ticket and pick none. Instead:

1. **Ask the user**, in one round, about whatever applies:
   - tickets that were handed back and are still open: what should happen to each
   - open tickets that nobody can work, because they wait for something outside the map or someone outside the run claimed them: is the blocker gone, should the block be dropped, should the run take the ticket over, or is it out of scope
   - if no ticket is workable, what is left under "Not yet specified": which tickets it turns into, or whether it is out of scope
2. **Bring the map up to date** with the answers. Create new tickets unclaimed, with their blocking edges.
3. **Look at the map once more.** It is complete when no ticket under it is open and "Not yet specified" is empty.

If nothing under 1 applies, ask nothing, not even whether the map is complete: step 3 decides that. Details that the map leaves open are settled in the spec.

${COMMIT}

## Reporting

Report \`complete\` if the map is complete, otherwise the \`workable\` tickets. If neither fits, something still needs the user: ask again.

${WORKABLE}

${REPORT}`,
  report: {
    fields: z
      .object({
        complete: z.boolean().optional().describe("`true` if the map is complete."),
        workable: workable.optional(),
      })
      .refine((report) => (report.complete === true) !== (report.workable ?? []).length > 0, {
        message:
          "Give `complete` if the map is complete, otherwise the `workable` tickets, and not both. If neither fits, ask the user again.",
      }),
    references: workableReferences,
  },
};
