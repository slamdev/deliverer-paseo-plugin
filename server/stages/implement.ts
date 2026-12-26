import { RUN } from "../../shared/first-prompt";
import { handedOn, type StoredRun } from "../run-store";
import { specInput, ticketInputs } from "./inputs";
import { prOrBranch } from "./pr-or-branch";
import { REPORT, SKILLS, childAgents, TRACKER_LATER, USER } from "./texts";
import type { Stage } from "./index";

const specOf = (run: StoredRun) => handedOn(run, "spec");
const ticketsOf = (run: StoredRun) => handedOn(run, "tickets").map(({ reference, title }) => `${reference}: ${title}`);

function branchOf({ branch }: StoredRun): string {
  if (!branch) throw new Error("No agent of this run has reported yet, so its branch is not known");
  return branch;
}

export const implement: Stage = {
  row: "implement",
  childRow: "implementer",
  skill: "implement-spec",
  startedWith: (run) => [specOf(run), ...ticketsOf(run)].join("\n"),
  inputs: (run) => [specInput(run), ...ticketInputs(run)],
  suffix: (run, childRow) => `${RUN}

## Your input

The spec is ${specOf(run)}. Its tickets are:

${ticketsOf(run)
  .map((ticket) => `- ${ticket}`)
  .join("\n")}

${USER}

${TRACKER_LATER}

${SKILLS}

${childAgents(childRow)}

## Where this run differs from the skill

"PR" also means a GitLab merge request. The target branch is the one the PR merges into, normally the default branch.

- **"Create the integration branch."** It exists: \`${branchOf(run)}\`, checked out in this workspace. Stay on it. Subagents without a worktree of their own work here, one merger at a time.
- **"each in its own worktree on its own branch"**: that is a Paseo workspace. Create it with \`create_workspace\`, \`isolation: "worktree"\`, \`baseBranch: "refs/heads/${branchOf(run)}"\` and \`background: true\`. Then create the implementer in it with \`workspaceId\` and \`background: false\`.
- **"If the issue tracker closes work through PRs, or the user asks for one"**: always open the draft PR if the repository has a forge. If the branch already has an open PR, take that one over: turn it back into a draft, and keep its target and its closing references. Ignore a merged or closed one.
- **"marked as closing the spec and tickets"**: unless the tracker doc has its own rule about closing issues. Then follow that.
- **Tickets on a forge stay open** until the PR is merged. Keep track yourself of which ones are done, because the tracker still shows them as blocking.
- **Test seams**: \`tdd\` says to confirm seams with the user. The seams in the spec's "Testing Decisions" are confirmed. If an implementer needs another one, it decides, and names the seam and the reason in its commit message and in its result. Put this in every implementer's task.
- **Before the code review**, merge the current target branch. The review's fixed point is the target branch, and its spec is ${specOf(run)}.
- **"rewrite its body [...] and mark it ready for review"**: leave both to the next stage. Post the review's two reports as comments on the draft, together with a list of the seams that implementers added.
- **"Otherwise, resolve each ticket"**: tickets kept as files are set to resolved on this branch, also when there is a PR.
- **A ticket that can't be finished**, an expired login or a refused push goes to the user as a question.

## Reporting

When every ticket is merged, the review's findings are fixed, the implementers' workspaces are archived, and everything is committed and pushed, report the draft as \`pr\`. Without a forge, report the \`branch\`.

${REPORT}`,
  report: prOrBranch("The draft PR"),
};
