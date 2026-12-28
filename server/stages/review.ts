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

// `null` for a reviewer that the run doesn't have.
function reviewerValues({ reviewers }: Rows, reviewer: ReviewerId) {
  const row = reviewers.find(({ kind }) => kind === reviewer)?.row;
  if (!row) return null;
  return { provider: providerAndModel(row), settings: JSON.stringify(agentSettings(row)), effort: effortOf(row) };
}

export const review: Stage = {
  row: "review",
  childRow: "implementer",
  startedWith: (run) => codeStartedWith(run, "review"),
  inputs: (run) => codeInputs(run, "review"),
  text: "stages/review",
  values: (run, rows) => ({
    ...codeValues(run, "review"),
    codeReview: reviewerValues(rows, "codeReview"),
    securityReview: reviewerValues(rows, "securityReview"),
    ...childAgentValues(rows),
  }),
  report: prOrBranch("The draft PR"),
};
