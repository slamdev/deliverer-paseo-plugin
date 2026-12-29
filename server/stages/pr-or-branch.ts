import { z } from "zod";
import type { StageId } from "../../shared/stages";
import { branch, pr, PR } from "../references";
import { handedOn, type Report, type StoredRun } from "../run-store";
import { specInput } from "./inputs";
import type { Input, Stage } from "./index";

type Code = Pick<Report, "pr" | "branch">;

// What was handed on last, with the human's corrections. What the stage in `except` has reported doesn't count.
export const findCode = ({ agents }: StoredRun, except?: StageId): Code | undefined =>
  agents
    .flatMap(({ stage, corrected, report }) => [corrected, stage === except ? undefined : report])
    .findLast((handed) => handed?.pr ?? handed?.branch);

function codeOf(run: StoredRun, startedStage: StageId): Code {
  const code = findCode(run, startedStage);
  if (!code) throw new Error("No stage of this run has handed on a PR or a branch");
  return code;
}

export function branchOf({ branch }: StoredRun): string {
  if (!branch) throw new Error("No agent of this run has reported yet, so its branch is not known");
  return branch;
}

function codeInput(run: StoredRun, stage: StageId): Input {
  const { pr, branch = "" } = codeOf(run, stage);
  // The later stages look at the run's own branch, also where the human corrects the PR.
  const [kind, label, value] =
    pr === undefined ? (["branch", "Branch", branch] as const) : (["pr", "PR from the run's branch", pr] as const);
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
export function codeStartedWith(run: StoredRun, stage: StageId): string {
  const { pr, branch } = codeOf(run, stage);
  return `${pr ?? branch}\n${handedOn(run, "spec")}`;
}

// What the handoff suffix of every stage that starts from code names.
export function codeValues(run: StoredRun, stage: StageId) {
  const { pr = null, branch = branchOf(run) } = codeOf(run, stage);
  return { pr, branch, spec: handedOn(run, "spec") };
}

export const codeInputs = (run: StoredRun, stage: StageId): Input[] => [codeInput(run, stage), specInput(run)];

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
