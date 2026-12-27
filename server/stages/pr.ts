import { codeInputs, codeStartedWith, codeValues, prOrBranch } from "./pr-or-branch";
import type { Stage } from "./index";

export const pr: Stage = {
  row: "pr",
  skill: "pr",
  startedWith: (run) => codeStartedWith(run, "pr"),
  inputs: (run) => codeInputs(run, "pr"),
  text: "stages/pr",
  values: (run) => codeValues(run, "pr"),
  report: prOrBranch("The PR"),
};
