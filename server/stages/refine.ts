import { z } from "zod";
import { RUN } from "../../shared/first-prompt";
import { ISSUE, issue } from "../references";
import { BRIEFING, COMMIT, PLAN, REPORT, SKILLS, childAgents, TRACKER_FIRST, USER } from "./texts";
import type { Stage } from "./index";

export const refine: Stage = {
  row: "refine",
  skill: "grill-with-docs",
  startedWith: ({ work }) => work,
  inputs: () => [],
  suffix: ({ work }, childRow) => `${RUN}

${PLAN}

## The work

The user submitted this. If it names an issue, read that with its comments first.

${work}

${USER}

${TRACKER_FIRST}

${SKILLS}

${childAgents(childRow)}

## What you hand on: a briefing

The skill does not say what happens at the end. Here, the user's confirmation that you have a shared understanding is the go-ahead to publish a briefing, as a new issue without a triage label, or as \`briefing.md\` in the feature's folder. The next agent writes the spec from it and cannot ask about it, so whatever is missing will be guessed. Its title names the work. Its body is:

${BRIEFING}

${COMMIT}

## Reporting

When the briefing is published and everything is committed, report it as \`briefing\`.

${REPORT}`,
  report: {
    fields: z.object({ briefing: z.string().describe(`The briefing: ${ISSUE}`) }),
    references: ({ briefing }) => issue(briefing),
  },
};
