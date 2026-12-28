import { z } from "zod";
import { endingSchema } from "../../shared/run";
import { childAgentValues } from "../agent-config";
import { codeInputs, codeStartedWith, codeValues } from "./pr-or-branch";
import type { Stage } from "./index";

export const ship: Stage = {
  row: "ship",
  childRow: "implementer",
  startedWith: (run) => codeStartedWith(run, "ship"),
  inputs: (run) => codeInputs(run, "ship"),
  text: "stages/ship",
  values: (run, rows) => ({ ...codeValues(run, "ship"), ...childAgentValues(rows) }),
  report: {
    fields: z.object({ ending: endingSchema.describe("How the PR ended.") }),
    references: () => [],
  },
};
