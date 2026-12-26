import { z } from "zod";
import { branch, pr, PR } from "../references";
import type { Stage } from "./index";

// The report of the stages that hand on code.
export const prOrBranch = (whichPr: string): Stage["report"] => ({
  fields: z
    .object({
      pr: z.string().optional().describe(`${whichPr}: ${PR}`),
      branch: z.string().optional().describe("Only where the repository has no forge: the name of the branch."),
    })
    .refine((report) => (report.pr === undefined) !== (report.branch === undefined), {
      message: "Give `pr`, or `branch` where there is no forge, and not both.",
    }),
  references: (report) => [...pr(report.pr), ...branch(report.branch)],
});
