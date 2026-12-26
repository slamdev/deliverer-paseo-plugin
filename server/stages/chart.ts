import { z } from "zod";
import { RUN } from "../../shared/first-prompt";
import { ISSUE, issue } from "../references";
import { BRIEFING, COMMIT, PLAN, REPORT, SKILLS, childAgents, TRACKER_FIRST, USER, WORKABLE } from "./texts";
import { workable, workableReferences } from "./workable";
import type { Stage } from "./index";

export const chart: Stage = {
  row: "chart",
  skill: "wayfinder",
  startedWith: ({ work }) => work,
  inputs: () => [],
  suffix: ({ work }, childRow) => `${RUN}

${PLAN}

## The work

Chart a map for this work. The user submitted it. If it names an issue, read that with its comments first.

${work}

${USER}

${TRACKER_FIRST}

${SKILLS}

${childAgents(childRow)}

## Where this run differs from the skill

- **"Name the destination."** The finished map is turned into one spec, and the run implements it. That the destination is a spec is therefore given. Settle with the user what the spec has to cover.
- **"If this surfaces no fog"**: ask the user whether to go straight to the spec, which you recommend, or to chart a map anyway. For the spec, publish a briefing instead of a map, as a new issue without a triage label, or as \`briefing.md\` in the feature's folder. The next agent cannot ask about it, so whatever is missing will be guessed. Its title names the work, and its body is the template at the end of this section.
- **"Fire the research subagents."** Skip this step. The run starts an agent for every workable ticket, research included.
- **Claims**: leave every ticket unclaimed.
- **Source**: the map's Notes begin with a line \`**Source:**\` that names the submitted issue and says whether this work is that issue or only mentions it. Without an issue it says "submitted as text".

${BRIEFING}

${COMMIT}

## Reporting

When the map, its tickets and their blocking edges are published and everything is committed, report \`map\` and the \`workable\` tickets. Without a map, report the \`briefing\`.

${WORKABLE}

${REPORT}`,
  report: {
    fields: z
      .object({
        map: z.string().optional().describe(`The map: ${ISSUE}`),
        workable: workable.optional(),
        briefing: z.string().optional().describe(`Only where there is no map, the briefing: ${ISSUE}`),
      })
      .refine((report) => (report.map === undefined) === (report.workable === undefined), {
        message: "`map` and `workable` go together.",
      })
      .refine((report) => (report.map === undefined) !== (report.briefing === undefined), {
        message: "Give `map` and `workable`, or `briefing` where there is no map, and not both.",
      }),
    references: (report) => [...issue(report.map), ...workableReferences(report), ...issue(report.briefing)],
  },
};
