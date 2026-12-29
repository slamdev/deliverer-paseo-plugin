import { z } from "zod";
import { ISSUE, issue } from "../references";
import { handedOn, type StoredRun } from "../run-store";
import { specInput } from "./inputs";
import type { Stage } from "./index";

const input = (run: StoredRun) => handedOn(run, "spec");

export const tickets: Stage = {
  row: "tickets",
  skill: "to-tickets",
  startedWith: input,
  inputs: (run) => [specInput(run)],
  text: "stages/tickets",
  values: (run) => ({ spec: input(run) }),
  report: {
    fields: z.object({
      tickets: z
        .array(
          z.object({
            reference: z.string().describe(`The ticket: ${ISSUE}`),
            title: z.string().min(1).describe("Its title, without its number."),
          }),
        )
        .min(1)
        .describe("Every ticket of the spec, blockers first."),
    }),
    references: ({ tickets }) => (tickets ?? []).flatMap(({ reference }) => issue(reference)),
  },
};
