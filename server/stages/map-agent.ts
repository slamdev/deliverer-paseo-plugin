import { z } from "zod";
import { childAgentValues } from "../agent-config";
import { listHandedBack } from "../map-tickets";
import { handedOn } from "../run-store";
import { mapInput } from "./inputs";
import { workable, workableReferences } from "./workable";
import type { Stage } from "./index";

export const mapAgent: Stage = {
  row: "mapTicket",
  skill: "wayfinder",
  startedWith(run, agent) {
    const tickets = listHandedBack(run, agent).map(({ reference, title }) => `Handed back: ${reference}: ${title}`);
    return [handedOn(run, "map"), ...tickets].join("\n");
  },
  // Not those that were handed back: what is wrong with them, this agent settles with the human.
  inputs: (run) => [mapInput(run)],
  text: "stages/map-agent",
  values(run, rows, agent) {
    const handedBack = listHandedBack(run, agent).map(({ reference, title, reason }) => ({ reference, title, reason }));
    return {
      map: handedOn(run, "map"),
      hasHandedBack: handedBack.length > 0,
      handedBack,
      ...childAgentValues(rows),
    };
  },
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
