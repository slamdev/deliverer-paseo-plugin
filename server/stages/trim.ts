import { z } from "zod";
import { childAgentValues } from "../agent-config";
import { ISSUE, issue } from "../references";
import { handedOn, type StoredRun } from "../run-store";
import { specInput } from "./inputs";
import type { Stage } from "./index";

const input = (run: StoredRun) => handedOn(run, "spec");

export const trim: Stage = {
  row: "trim",
  skill: "grilling",
  startedWith: input,
  inputs: (run) => [specInput(run)],
  text: "stages/trim",
  values: (run, rows) => ({ spec: input(run), ...childAgentValues(rows) }),
  report: {
    fields: z.object({ spec: z.string().describe(`The spec: ${ISSUE}`) }),
    references: ({ spec }) => issue(spec),
  },
};
