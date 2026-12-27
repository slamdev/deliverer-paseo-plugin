import { RUN } from "../../shared/first-prompt";
import { handedOn, type StoredRun } from "../run-store";
import { codeInputs, codeOf, codeStartedWith, prOrBranch } from "./pr-or-branch";
import { LAST_STAGE_REPORT, TRACKER_LATER, USER } from "./texts";
import type { Stage } from "./index";

const specOf = (run: StoredRun) => handedOn(run, "spec");

export const pr: Stage = {
  row: "pr",
  skill: "pr",
  startedWith: (run) => codeStartedWith(run, "pr"),
  inputs: (run) => codeInputs(run, "pr"),
  suffix(run) {
    const { pr, branch } = codeOf(run, "pr");
    return `${RUN}

## Your input

This run's code is ${pr ? `in the draft PR ${pr}` : `on the branch \`${branch}\``}. The spec is ${specOf(run)}. Read both with their comments, and follow the spec's source line back to the briefing or map and to the submitted issue.

${USER}

${TRACKER_LATER}

## What this stage does

The skill covers only the PR's body. "PR" also means a GitLab merge request. The target branch is the one the PR merges into.

1. **Have a PR.** If there is none and the repository has a forge, push the branch and open one as a draft.
2. **Bring it up to date.** If it conflicts with the target branch, merge that and resolve the conflict.
3. **Write the body** with the skill's template. Gather the evidence yourself, by running the change. Name the test seams that implementers added under Evidence.
4. **Closing references**: keep those that are there, and make sure they cover the tickets, the spec, the briefing or map, and the submitted issue if this work is that issue. If the tracker doc has its own rule about closing issues, follow that and only mention them. If the target is not the default branch, say that the issues stay open after the merge.
5. **Mark it ready for review**, at once unless the repository's own rules ask for more first, such as green checks. Then wait for that, and repair what is red.

Threads on the PR that begin with \`ASSUMPTION\` are choices that the spec left open, each with the user's verdict. A verdict counts like the spec: don't undo one.

Threads that begin with \`FINDING\` are what a review of the code found, each with its answer. Don't undo a fix.

Change code only for a conflict or for a check you have to wait for, and commit and push that. If a repair would change what the spec asks for, or the forge refuses you, ask the user.

Without a forge there is no PR: write the body as a message in this chat.

## Reporting

When the PR is ready for review, report it as \`pr\`. Without a forge, report the \`branch\`. This ends the run, so do not watch checks or reviews afterwards.

${LAST_STAGE_REPORT}`;
  },
  report: prOrBranch("The PR"),
};
