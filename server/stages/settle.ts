import { childAgentValues } from "../agent-config";
import { handedOn } from "../run-store";
import { codeInputs, codeStartedWith, codeValues, prOrBranch } from "./pr-or-branch";
import type { Stage } from "./index";

export const settle: Stage = {
  row: "settle",
  childRow: "implementer",
  skill: "grilling",
  startedWith: (run) => codeStartedWith(run, "settle"),
  inputs: (run) => codeInputs(run, "settle"),
  text: "stages/settle",
  values: (run, rows) => ({ ...codeValues(run, "settle"), spec: handedOn(run, "spec"), ...childAgentValues(rows) }),
  report: prOrBranch("The draft PR"),
};
