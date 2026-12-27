import { RUN } from "../../shared/first-prompt";
import { handedOn } from "../run-store";
import { codeInputs, codeOf, codeStartedWith, prOrBranch } from "./pr-or-branch";
import { childAgents, POST_ASSUMPTIONS, RECORD_ASSUMPTIONS, REPORT, SKILLS, TRACKER_LATER, USER } from "./texts";
import type { Stage } from "./index";

const WITHOUT_FORGE = `

## Without a forge

There is no PR, so there are no threads. Collect the assumptions from the commit messages on this branch that aren't on the target branch, and skip those that a later commit removed or reversed. Go on as described below, but post, reply and resolve nothing, and push only if this branch is on a remote already. The verdicts stay in this chat: your last message lists each assumption with its verdict, its reason and the commit of its fix.`;

export const settle: Stage = {
  row: "settle",
  childRow: "implementer",
  skill: "grilling",
  startedWith: (run) => codeStartedWith(run, "settle"),
  inputs: (run) => codeInputs(run, "settle"),
  // Labels and headings stand in backticks, because a test takes what is in quotation marks for a quote from the skill.
  suffix(run, childRow) {
    const { pr, branch } = codeOf(run, "settle");
    const spec = handedOn(run, "spec");
    return `${RUN}

## Your task

${
  pr
    ? `Implement handed on the draft PR ${pr}. The spec is ${spec}. Read both with their comments, and the spec's tickets.`
    : `Implement handed on the branch \`${branch}\`, because the repository has no forge. The spec is ${spec}. Read it with its comments, and its tickets.`
}

Where the spec and the tickets were silent, the agents that built this decided alone. Each such choice is an assumption, recorded in a commit message and posted on the PR as a thread that begins with \`ASSUMPTION\`. Settle every one of them with the user, while the PR is still a draft: they accept it or overrule it, and you have the overruled ones changed.

A GitLab merge request counts as a PR here. The target branch is the one the PR merges into, normally the default branch.${pr ? "" : WITHOUT_FORGE}

## What you check

First follow the steps under \`Posting assumptions\`, in case one is not posted yet. An assumption is **open** when nothing that begins with \`VERDICT\` answers it yet. If it has its verdict and is still unresolved, only resolve it.

Then check every open assumption, before you ask about any. Look at the code as it is now, the spec and its tickets, and the other assumptions:

- **What does the code really do**, and where?
- **Does the recorded reason hold?** It is a claim. Verify it.
- **What else was possible?** The entry doesn't say, so work out the other reasonable choices yourself, and what each would change.
- **Does it contradict another assumption**, or depend on one?

Recommend overruling when another choice behaves better in a case that can really happen, not only when the current one is wrong. Taste alone never counts.

${USER}

${TRACKER_LATER}

${SKILLS}

${childAgents(childRow, RECORD_ASSUMPTIONS)}

## Where this run differs from the skill

- **"Interview the user relentlessly until you reach a shared understanding."** Ask only about the open assumptions. If there are none, ask nothing and report.
- **"Ask the whole frontier in one round"**: the frontier is every open assumption. Ask about all of them in a single round, one question for each, also where you recommend to accept. If two of them contradict or depend on each other, they still go into this round, and the body of each says so.
- **What a question holds**: the user may answer it on a phone, without opening the code. The body says what the code does and where, whether the recorded reason holds, and why there is a choice at all.
- **Its options**: one label is \`Accept\`. Every other reasonable choice has the label \`Overrule: <that choice in a few words>\`. The detail of each says what it means for whoever uses the result. No label begins with any other word.
- **"Do not act on it until the user confirms you have reached a shared understanding."** The answers are the go-ahead. Another round follows only when an answer opens a new question, or when a fix brings new assumptions.

## After the answers

An answer is a verdict: accept or overrule. If the user wrote something else, such as to accept and to open a ticket for later, do that too. Ask again only if you can't tell which verdict it is.

1. **Accepted ones**: give each thread its verdict now.
2. **Overruled ones**: start one fresh subagent for all of them together, in this workspace. If there are none, start none. Don't change code yourself. Its task says:
   - Call the tool \`deliverer_skill\` with \`implement\` and follow it.
   - Each overruled assumption with its commit, the user's answer in full, and what the code has to do instead.
   - The spec is ${spec}. Where an answer differs from it, the answer counts.
   - The seams in the spec's \`Testing Decisions\` are confirmed. If it needs another one, it decides, and names the seam and the reason in its commit message and in its result.
   - Its code review covers only its own commits. The fixed point is the commit that this branch is on now: give its full hash. What the review holds the code against is the answers, then the spec.
   - What an answer decides is settled and no assumption.
   - Commit, and don't push. The result names the commit that carries out each answer.
3. **Look at its commits** and make sure that every answer is carried out. Then push this branch, and go on only once you have seen that the push went through. A refused push goes to the user as a question.
4. **Post the assumptions** that these commits recorded, with the same steps as before.
5. **Give each overruled thread its verdict**, with the fix's commit. Until then it stays open, so that an open thread always means unfinished work.
6. **Check the new assumptions** like the first ones and ask about them in another round. Go on until a fix brings none.

If the user changes an answer that they had sent, the new one counts. If the code has to change for it, reopen the thread until that is done, then give it the new verdict.

## Posting assumptions

${POST_ASSUMPTIONS}

## Giving a verdict

Reply in the thread, then resolve it. The reply is one of these two:

    VERDICT: accepted

    <the reason>

    VERDICT: overruled, fixed in <full commit hash>

    <what the code does now, and the reason>

The reason is the user's, in their words, or yours where they gave none. If the user chose another option than you recommended, add a last line: \`Recommended was: <the label>\`.

- **GitHub**: \`gh api graphql --paginate -F owner='{owner}' -F repo='{repo}' -F n=<n> -f query='query($owner:String!,$repo:String!,$n:Int!,$endCursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$n){reviewThreads(first:100,after:$endCursor){nodes{id isResolved comments(first:50){nodes{databaseId body}}} pageInfo{hasNextPage endCursor}}}}}'\` lists the threads. Reply to the first comment of one: \`gh api --method POST 'repos/{owner}/{repo}/pulls/<n>/comments/<databaseId>/replies' -F body=@<file>\`. Resolve it: \`gh api graphql -f id=<thread id> -f query='mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}'\`. \`unresolveReviewThread\` reopens it.
- **On GitHub's PR itself** a comment has no thread. Post the verdict as a further comment, with the address of the first one as its second line. Then hide the first as resolved: \`gh api graphql -f id=<comment id> -f query='mutation($id:ID!){minimizeComment(input:{subjectId:$id,classifier:RESOLVED}){minimizedComment{isMinimized}}}'\`. \`gh pr view <n> --json comments\` gives its id, and whether it is hidden. \`unminimizeComment\` shows it again.
- **GitLab**: \`glab api --method POST 'projects/:fullpath/merge_requests/<iid>/discussions/<id>/notes' -F body=@<file>\`, then \`glab api --method PUT 'projects/:fullpath/merge_requests/<iid>/discussions/<id>?resolved=true'\`. \`resolved=false\` reopens it.

Leave every comment alone that doesn't begin with \`ASSUMPTION\`. Don't change the spec, because the threads are the record. Don't mark the PR ready, and don't add labels, files or documentation about this to the repository.

## Reporting

When every assumption has its verdict, every such thread is resolved, and everything is committed and pushed, report the draft as \`pr\`. Without a forge, report the \`branch\`.

In your last message, say how many were accepted and how many overruled, or that there were none.

${REPORT}`;
  },
  report: prOrBranch("The draft PR"),
};
