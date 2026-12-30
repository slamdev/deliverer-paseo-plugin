import { z } from "zod";
import { childAgentValues } from "../agent-config";
import { codeInputs, codeStartedWith, codeValues } from "./pr-or-branch";
import type { Stage } from "./index";

export const merge: Stage = {
  row: "merge",
  childRow: "implementer",
  startedWith: (run) => codeStartedWith(run, "merge"),
  inputs: (run) => codeInputs(run, "merge"),
  text: "stages/merge",
  values: (run, rows) => ({ ...codeValues(run, "merge"), ...childAgentValues(rows) }),
  report: {
    fields: z
      .object({
        merged: z.literal(true).optional().describe("`true` if the PR is merged, by whomever."),
        ending: z.literal("closed").optional().describe("Only where the PR was closed without a merge."),
      })
      .refine((report) => (report.merged === undefined) !== (report.ending === undefined), {
        message: "Give `merged`, or `ending` where the PR was closed without a merge, and not both.",
      }),
    references: () => [],
  },
};
