import { handedOn } from "../run-store";
import { codeInputs, codeStartedWith, codeValues, prOrBranch } from "./pr-or-branch";
import type { Stage } from "./index";

export const pr: Stage = {
  row: "pr",
  skill: "pr",
  startedWith: (run) => codeStartedWith(run, "pr"),
  inputs: (run) => codeInputs(run, "pr"),
  text: "stages/pr",
  values: (run) => ({ ...codeValues(run, "pr"), spec: handedOn(run, "spec") }),
  report: prOrBranch("The PR"),
};
