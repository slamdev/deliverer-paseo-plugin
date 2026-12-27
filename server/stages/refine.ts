import { z } from "zod";
import { childAgentValues } from "../agent-config";
import { ISSUE, issue } from "../references";
import { workable, workableReferences } from "./workable";
import type { Stage } from "./index";

export const refine: Stage = {
  row: "refine",
  skill: "wayfinder",
  startedWith: ({ work }) => work,
  inputs: () => [],
  text: "stages/refine",
  values: ({ work }, rows) => ({ work, ...childAgentValues(rows) }),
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
