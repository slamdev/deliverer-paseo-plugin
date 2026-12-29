import { childAgentValues } from "../agent-config";
import { handedOn, type StoredRun } from "../run-store";
import { specInput, ticketInputs } from "./inputs";
import { branchOf, prOrBranch } from "./pr-or-branch";
import type { Stage } from "./index";

const specOf = (run: StoredRun) => handedOn(run, "spec");
const ticketsOf = (run: StoredRun) => handedOn(run, "tickets");

export const implement: Stage = {
  row: "implement",
  childRow: "implementer",
  skill: "implement-spec",
  startedWith: (run) =>
    [specOf(run), ...ticketsOf(run).map(({ reference, title }) => `${reference}: ${title}`)].join("\n"),
  inputs: (run) => [specInput(run), ...ticketInputs(run)],
  text: "stages/implement",
  values: (run, rows) => ({
    spec: specOf(run),
    tickets: ticketsOf(run).map(({ reference, title }) => ({ reference, title })),
    branch: branchOf(run),
    ...childAgentValues(rows),
  }),
  report: prOrBranch("The draft PR"),
};
