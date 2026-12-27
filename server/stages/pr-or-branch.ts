import { z } from "zod";
import { branch, pr, PR } from "../references";
import { handedOn, type Report, reportOf, type StoredRun } from "../run-store";
import { specInput } from "./inputs";
import type { Input, Stage } from "./index";

// What Implement handed on, unless the human has corrected it since.
export const codeOf = (run: StoredRun): Report =>
  run.agents.findLast(({ corrected }) => corrected?.pr ?? corrected?.branch)?.corrected ?? reportOf(run, "implement");

function codeInput(run: StoredRun): Input {
  const { pr, branch = "" } = codeOf(run);
  const [kind, label, value] = pr === undefined ? (["branch", "Branch", branch] as const) : (["pr", "PR", pr] as const);
  return {
    id: kind,
    label,
    kind,
    value,
    correct: (_, agent, corrected) => {
      agent.corrected = { ...agent.corrected, [kind]: corrected };
    },
  };
}

// What the human sees as the input of a stage that starts from code, and the references in it.
export function codeStartedWith(run: StoredRun): string {
  const { pr, branch } = codeOf(run);
  return `${pr ?? branch}\n${handedOn(run, "spec")}`;
}

export const codeInputs = (run: StoredRun): Input[] => [codeInput(run), specInput(run)];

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
