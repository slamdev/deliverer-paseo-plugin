import { z } from "zod";
import { RUN } from "../../shared/first-prompt";
import { ISSUE, issue } from "../references";
import { BRIEFING, COMMIT, PLAN, REPORT, SKILLS, childAgents, TRACKER_FIRST, USER, WORKABLE } from "./texts";
import { workable, workableReferences } from "./workable";
import type { Stage } from "./index";

export const refine: Stage = {
  row: "refine",
  skill: "wayfinder",
  startedWith: ({ work }) => work,
  inputs: () => [],
  // `Without a map` stands in backticks, because it is a heading of this suffix, and a test takes what is in quotation
  // marks for a quote from the skill.
  suffix: ({ work }, rows) => `${RUN}

${PLAN}

## The work

The user submitted this. If it names an issue, read that with its comments first.

${work}

${USER}

${TRACKER_FIRST}

${SKILLS}

${childAgents(rows.children)}

## Where this run differs from the skill

"Chart the map" is your part of the skill. It can end without a map, and you decide whether it does.

- **"Name the destination."** What you hand on is turned into one spec, and the run implements it. That the destination is a spec is therefore given. Settle with the user what the spec has to cover.
- **"Stop and ask the user how they'd like to proceed."** Don't stop, and don't ask whether there should be a map. Decide it, and tell the user in this chat what you decided and why, in a sentence or two. If there is fog, name it and chart the map. If there is none, say plainly that this work needs no map and that they can still ask for one, and go on as under \`Without a map\`.
- **"Fire the research subagents."** Skip this step. The run starts an agent for every workable ticket, research included.
- **"it hand-resolves nothing"** holds only for a map. Without one, you settle every decision here, together with the user.
- **Claims**: leave every ticket unclaimed.
- **The map's Notes** begin with a line \`**Source:**\` that names the submitted issue and says whether this work is that issue or only mentions it. Without an issue it says "submitted as text", and the submitted text follows word for word as a quote, because later agents find it nowhere else. After that they list every decision that was made before the map existed, each with its reason, because "Decisions so far" only links tickets.

## Without a map

So far you have asked broadly, to find the open decisions. Now settle them:

1. **Grill in depth**, with \`grilling\` and \`domain-modeling\`, until no decision is open. What the user has already answered is settled, so don't ask it again.
2. **If fog turns up after all, or the user asks for a map**, say so and chart one, as the skill describes. This is possible until the briefing is published.
3. **Publish a briefing** once the user has confirmed that you have a shared understanding. That is the go-ahead, and you need no other. Publish it as a new issue without a triage label, or as \`briefing.md\` in the feature's folder. The next agent writes the spec from it and cannot ask about it, so whatever is missing will be guessed. Its title names the work. Its body is:

${BRIEFING}

${COMMIT}

## Reporting

When the map, its tickets and their blocking edges are published and everything is committed, report \`map\` and the \`workable\` tickets. Without a map, report the \`briefing\` once it is published and everything is committed.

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
