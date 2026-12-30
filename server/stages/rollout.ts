import { z } from "zod";
import { rolloutEndingSchema } from "../../shared/run";
import { codeInputs, codeStartedWith, codeValues } from "./pr-or-branch";
import type { Stage } from "./index";

export const rollout: Stage = {
  row: "rollout",
  startedWith: (run) => codeStartedWith(run, "rollout"),
  inputs: (run) => codeInputs(run, "rollout"),
  text: "stages/rollout",
  values: (run) => codeValues(run, "rollout"),
  report: {
    fields: z.object({ ending: rolloutEndingSchema.describe("How the rollout ended.") }),
    references: () => [],
  },
};
