import { z } from "zod";
import { RUN } from "../../shared/first-prompt";
import { ISSUE, issue } from "../references";
import { findHandedOn, handedOn, type StoredRun } from "../run-store";
import { briefingInput, mapInput } from "./inputs";
import { COMMIT, PLAN, REPORT, TRACKER_LATER, USER } from "./texts";
import type { Stage } from "./index";

const input = (run: StoredRun) => findHandedOn(run, "map") ?? handedOn(run, "briefing");

export const spec: Stage = {
  row: "spec",
  skill: "to-spec",
  startedWith: input,
  inputs: (run) => [findHandedOn(run, "map") === undefined ? briefingInput(run) : mapInput(run)],
  suffix: (run) => `${RUN}

${PLAN}

## Your input

${input(run)}

The skill speaks of "the current conversation". You were not part of it: this briefing or map stands in for it. Read it in full with its comments, then everything it points to. For a map, that includes the answer of every closed ticket.

${USER}

${TRACKER_LATER}

## Where this run differs from the skill

- **"Do NOT interview the user"** holds, also for gaps. The seam check is your only question. Where the input leaves something open or contradicts itself, decide it in the way that fits the input best, and list it with your reason under a heading \`### Assumptions\` in "Further Notes".
- **"Testing Decisions"** also lists every seam the user agreed to. The agents that implement the spec treat those as confirmed.
- **Source**: the spec's body begins with a line \`**Source:**\` that gives the reference of the briefing or map, and repeats that one's own source line.
- **A map kept as files**: put the spec in a new folder beside the map's, because both number their tickets from \`01\`.

${COMMIT}

## Reporting

When the spec is published and everything is committed, report it as \`spec\`.

${REPORT}`,
  report: {
    fields: z.object({ spec: z.string().describe(`The spec: ${ISSUE}`) }),
    references: ({ spec }) => issue(spec),
  },
};
