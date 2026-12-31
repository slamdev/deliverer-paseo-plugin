import { z } from "zod";
import { ISSUE, issue } from "../references";
import { findHandedOn, handedOn, type StoredRun } from "../run-store";
import { briefingInput, mapInput } from "./inputs";
import type { Stage } from "./index";

const input = (run: StoredRun) => findHandedOn(run, "map") ?? handedOn(run, "briefing");

export const spec: Stage = {
  row: "spec",
  skill: "to-spec",
  startedWith: input,
  inputs: (run) => [findHandedOn(run, "map") === undefined ? briefingInput(run) : mapInput(run)],
  text: "stages/spec",
  values: (run) => ({ briefingOrMap: input(run) }),
  report: {
    fields: z.object({
      spec: z.string().describe(`The spec: ${ISSUE}`),
      title: z
        .string()
        .trim()
        .min(1)
        .describe('The title of the spec, without its number and without a leading "Spec:".'),
    }),
    references: ({ spec }) => issue(spec),
  },
};
