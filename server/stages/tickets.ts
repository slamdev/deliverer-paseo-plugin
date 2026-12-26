import { z } from "zod";
import { RUN } from "../../shared/first-prompt";
import { ISSUE, issue } from "../references";
import { handedOn, type StoredRun } from "../run-store";
import { specInput } from "./inputs";
import { COMMIT, PLAN, REPORT, TRACKER_LATER, USER } from "./texts";
import type { Stage } from "./index";

const input = (run: StoredRun) => handedOn(run, "spec");

export const tickets: Stage = {
  row: "tickets",
  skill: "to-tickets",
  startedWith: input,
  inputs: (run) => [specInput(run)],
  suffix: (run) => `${RUN}

${PLAN}

## Your input

The spec is ${input(run)}. Read it in full with its comments.

${USER}

${TRACKER_LATER}

## Where this run differs from the skill

**"Present the proposed breakdown as a numbered list."** The whole list goes into the first question of the round, because the user may see only that. Publish once they approve.

${COMMIT}

## Reporting

When every approved ticket is published with its blocking edges and everything is committed, report all of them as \`tickets\`, each with its reference and title.

${REPORT}`,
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
