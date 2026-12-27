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

// The format of an entry is indented and not fenced, because the child rules around it are a fenced block.
const RECORD_ASSUMPTIONS = `### Assumptions

An assumption is a choice that your code makes silently where the ticket and the spec are silent or ambiguous. Both must hold:

- a different reasonable engineer could have gone the other way, **and**
- going the other way would change behaviour the spec cares about.

The first alone is taste, the second alone is a forced move. Record neither. What the spec lists as an assumption is settled, and a test seam that you add is not one. Zero assumptions is a valid result.

Note each assumption as you make it, and don't stop to ask about it. Put it in the message of the commit that contains the code, also of a merge commit, after the description. Leave the section out when there are none:

    Assumptions:
    1. file: <path>; line: <number>;
       assumed: <what the code does>;
       reason: <why, including anything you tried or found in the code that ruled another choice out>

- **Before you record one**, name to yourself the other choice and the behaviour it would change. If you can't, it isn't an assumption. Don't write that alternative down: a separate review explores the options independently.
- **Before you commit**, open the file at that line and check that it is the code the assumption is about.
- **Keep the commits**: merge branches without a squash, and don't rebase once a commit has recorded an assumption. The review refers to those commit hashes.`;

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

${childAgents(childRow, RECORD_ASSUMPTIONS)}

## Where this run differs from the skill

"PR" also means a GitLab merge request. The target branch is the one the PR merges into, normally the default branch.

- **"Create the integration branch."** It exists: \`${branchOf(run)}\`, checked out in this workspace. Stay on it. Subagents without a worktree of their own work here, one merger at a time.
- **"each in its own worktree on its own branch"**: that is a Paseo workspace. Create it with \`create_workspace\`, \`isolation: "worktree"\`, \`baseBranch: "refs/heads/${branchOf(run)}"\` and \`background: true\`. Then create the implementer in it with \`workspaceId\` and \`background: false\`.
- **"If the issue tracker closes work through PRs, or the user asks for one"**: always open the draft PR if the repository has a forge. If the branch already has an open PR, take that one over: turn it back into a draft, and keep its target and its closing references. Ignore a merged or closed one.
- **"marked as closing the spec and tickets"**: unless the tracker doc has its own rule about closing issues. Then follow that.
- **Tickets on a forge stay open** until the PR is merged. Keep track yourself of which ones are done, because the tracker still shows them as blocking.
- **Test seams**: \`tdd\` says to confirm seams with the user. The seams in the spec's "Testing Decisions" are confirmed. If an implementer needs another one, it decides, and names the seam and the reason in its commit message and in its result. Put this in every implementer's task.
- **Merging**: ticket branches are merged with their commits intact. No squash, and no rebase once a commit has recorded an assumption, because the threads below name commit hashes.
- **Before the code review**, merge the current target branch. The review's fixed point is the target branch, and its spec is ${specOf(run)}.
- **"rewrite its body [...] and mark it ready for review"**: leave both to the next stage. Post the review's two reports as comments on the draft, together with a list of the seams that implementers added.
- **"Otherwise, resolve each ticket"**: tickets kept as files are set to resolved on this branch, also when there is a PR.
- **A ticket that can't be finished**, an expired login or a refused push goes to the user as a question.

## Assumptions

The block "Rules for this agent" has your agents record their assumptions in commit messages. You post each one on the draft PR, where a separate review adjudicates it after this run. Do that yourself, once the fixes for the code review are merged and pushed:

1. **Collect them.** Read every commit message on this branch that isn't on the current target branch, in full, and collect the \`Assumptions:\` entries. If a later commit removed or reversed an assumption, skip it.
2. **Read all existing comments on the PR**, every page, those on lines and files as well as those on the PR itself. Skip any assumption that is already posted.
3. **Post each remaining one as its own resolvable thread**, with this body:

       ASSUMPTION (<full commit hash>)

       <the entry, verbatim>

   Later commits move lines, so find the recorded line's text in the current head and anchor there. If the diff doesn't include that line, anchor to the file. If the diff doesn't include the file, post on the PR itself.

   Write each body to a file in a \`mktemp -d\` directory and pass the file, so that the shell can't mangle quotes or backticks:
   - **GitHub**: \`gh api --method POST 'repos/{owner}/{repo}/pulls/<n>/comments' -F body=@<file> -f commit_id=<head sha> -f path=<path> -F line=<line> -f side=RIGHT\`. For a file anchor, replace \`line\` and \`side\` with \`-f subject_type=file\`. On the PR itself: \`gh pr comment <n> --body-file <file>\`.
   - **GitLab**: \`glab api --method POST 'projects/:fullpath/merge_requests/<iid>/discussions' -F body=@<file> -F 'position={...}'\`, with \`position_type\`, \`new_path\`, \`old_path\`, \`new_line\` and the three SHAs from \`merge_requests/<iid>/versions\`. An unchanged line also needs \`old_line\`. For a file anchor, use \`"position_type":"file"\` and no line numbers. On the PR itself, leave \`position\` out.

   If a post fails, check whether the comment landed before you retry.
4. **Read the comments back** and confirm that each assumption has exactly one.

Leave every thread unresolved and don't reply to it. Don't add labels, files or documentation about this to the repository.

Without a forge, post nothing: the entries stay in the commit messages.

## Reporting

When every ticket is merged, the review's findings are fixed, the assumptions are posted, the implementers' workspaces are archived, and everything is committed and pushed, report the draft as \`pr\`. Without a forge, report the \`branch\`.

In your last message, give the number of assumptions posted, any that aren't on their line, and any you skipped because they were reversed. Without a forge, only say how many the commit messages hold.

${REPORT}`,
  report: prOrBranch("The draft PR"),
};
