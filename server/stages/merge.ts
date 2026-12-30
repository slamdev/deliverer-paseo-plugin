import { z } from "zod";
import { endingSchema } from "../../shared/run";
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
    fields: z.object({ ending: endingSchema.describe("How the PR ended.") }),
    references: () => [],
  },
};
