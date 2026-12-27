import { agentSettings, childAgentValues, providerAndModel } from "../agent-config";
import { handedOn } from "../run-store";
import { codeInputs, codeStartedWith, codeValues, prOrBranch } from "./pr-or-branch";
import type { Stage } from "./index";

export const review: Stage = {
  row: "review",
  childRow: "implementer",
  startedWith: (run) => codeStartedWith(run, "review"),
  inputs: (run) => codeInputs(run, "review"),
  text: "stages/review",
  values: (run, rows) => ({
    ...codeValues(run, "review"),
    spec: handedOn(run, "spec"),
    effort: rows.effort,
    reviewerProvider: providerAndModel(rows.agent),
    reviewerSettings: JSON.stringify(agentSettings(rows.agent)),
    ...childAgentValues(rows),
  }),
  report: prOrBranch("The draft PR"),
};
