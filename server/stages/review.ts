import type { ReviewerId, SettingsRow } from "../../shared/settings";
import { agentSettings, childAgentValues, providerAndModel } from "../agent-config";
import type { Rows } from "../settings-rows";
import { codeInputs, codeStartedWith, codeValues, prOrBranch } from "./pr-or-branch";
import type { Stage } from "./index";

// What `/code-review` takes. It also takes `ultra`, which is billed separately and which only a human may start.
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

function effortOf({ thinking }: SettingsRow): string {
  // Paseo runs this level of its own with `xhigh`.
  if (thinking === "ultracode") return "xhigh";
  return thinking !== null && EFFORTS.includes(thinking) ? thinking : "high";
}

type Reviewer = Rows["reviewers"][number];

const createdWith = ({ row }: Reviewer) => ({
  provider: providerAndModel(row),
  settings: JSON.stringify(agentSettings(row)),
});

// `null` for a reviewer that the run doesn't have.
function claudesValues({ reviewers }: Rows, id: ReviewerId) {
  const reviewer = reviewers.find(({ kind }) => kind === id);
  return reviewer ? { ...createdWith(reviewer), effort: effortOf(reviewer.row) } : null;
}

// Longer than any row of backticks in the text, so that nothing in it can end it, and than the fence of the rules.
function fenceFor(text: string): string {
  const rows = text.match(/`+/g) ?? [];
  return "`".repeat(Math.max(3, ...rows.map(({ length }) => length)) + 1);
}

const customValues = ({ reviewers }: Rows) =>
  reviewers.flatMap((reviewer) => {
    if (reviewer.kind !== "custom") return [];
    const { name, prompt } = reviewer;
    return [{ ...createdWith(reviewer), name, prompt, fence: fenceFor(prompt) }];
  });

export const review: Stage = {
  row: "review",
  childRow: "implementer",
  startedWith: (run) => codeStartedWith(run, "review"),
  inputs: (run) => codeInputs(run, "review"),
  text: "stages/review",
  values(run, rows) {
    const codeReview = claudesValues(rows, "codeReview");
    const securityReview = claudesValues(rows, "securityReview");
    const customReviewers = customValues(rows);
    return {
      ...codeValues(run, "review"),
      codeReview,
      securityReview,
      hasCommand: codeReview !== null || securityReview !== null,
      hasCustom: customReviewers.length > 0,
      hasOthers: codeReview !== null || customReviewers.length > 0,
      customReviewers,
      ...childAgentValues(rows),
    };
  },
  report: prOrBranch("The draft PR"),
};
