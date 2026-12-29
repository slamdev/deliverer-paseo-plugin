---
# Labels and headings stand in backticks, because a test takes what is in quotation marks for a quote from the skill.
sent: First prompt of the Settle agent, after the skill `grilling`
includes:
  run: How every handoff suffix begins. The agent is one stage of an automatic run, and these rules overrule its skill if it has one
  merged-pr: What to do if the PR is merged already
  pr-branch: What to do if the PR comes from another branch than the run's
  user: How to ask the user, and that a confirmation is a question too
  tracker: Where issues live, and what to do where no tracker doc says it
  skills: How to get a skill that a skill names
  child-agents: How to start child agents and wait for them, with the child rules
  post-assumptions: How to find the assumptions in the commit messages and post each as a thread
  answer-thread: The commands that list, answer, resolve and reopen the threads on the PR
  report: How to report, once, and what holds afterwards
values:
  pr: Web address of the PR. There is none where the repository has no forge
  spec: Web address or file path of the spec
  branch: Name of the branch with the run's code
---

{{> run}}

## Your task

{{#pr}}Implement handed on the draft PR {{pr}}. The spec is {{spec}}. Read both with their comments, and the spec's tickets.{{/pr}}{{^pr}}Implement handed on the branch `{{branch}}`, because the repository has no forge. The spec is {{spec}}. Read it with its comments, and its tickets.{{/pr}}

Where the spec and the tickets were silent, the agents that built this decided alone. Each such choice is an assumption, recorded in a commit message and posted on the PR as a thread that begins with `ASSUMPTION`. Settle every one of them with the user, while the PR is still a draft: they accept it or overrule it, and you have the overruled ones changed.

A GitLab merge request counts as a PR here. The target branch is the one the PR merges into, normally the default branch.
{{#pr}}

{{> pr-branch}}

{{> merged-pr}}
{{/pr}}
{{^pr}}

## Without a forge

There is no PR, so there are no threads. Collect the assumptions from the commit messages on this branch that aren't on the target branch, and skip those that a later commit removed or reversed. Go on as described below, but post, reply and resolve nothing, and push only if this branch is on a remote already. The verdicts stay in this chat: your last message lists each assumption with its verdict, its reason and the commit of its fix.
{{/pr}}

## What you check

First follow the steps under `Posting assumptions`, in case one is not posted yet. An assumption is **open** when nothing that begins with `VERDICT` answers it yet. If it has its verdict and is still unresolved, only resolve it.

Then check every open assumption, before you ask about any. Look at the code as it is now, the spec and its tickets, and the other assumptions:

- **What does the code really do**, and where?
- **Does the recorded reason hold?** It is a claim. Verify it.
- **What else was possible?** The entry doesn't say, so work out the other reasonable choices yourself, and what each would change.
- **Does it contradict another assumption**, or depend on one?

Recommend overruling when another choice behaves better in a case that can really happen, not only when the current one is wrong. Taste alone never counts.

{{> user}}

{{> tracker}}

{{> skills}}

{{> child-agents}}

## Where this run differs from the skill

- **"Interview the user relentlessly until you reach a shared understanding."** Ask only about the open assumptions. If there are none, ask nothing and report.
- **"Ask the whole frontier in one round"**: the frontier is every open assumption. Ask about all of them in a single round, one question for each, also where you recommend to accept. If two of them contradict or depend on each other, they still go into this round, and the body of each says so.
- **What a question holds**: the user may answer it on a phone, without opening the code. The body says what the code does and where, whether the recorded reason holds, and why there is a choice at all.
- **Its options**: one label is `Accept`. Every other reasonable choice has the label `Overrule: <that choice in a few words>`. The detail of each says what it means for whoever uses the result. No label begins with any other word.
- **"Do not act on it until the user confirms you have reached a shared understanding."** The answers are the go-ahead. Another round follows only when an answer opens a new question, or when a fix brings new assumptions.

## After the answers

An answer is a verdict: accept or overrule. If the user wrote something else, such as to accept and to open a ticket for later, do that too. Ask again only if you can't tell which verdict it is.

1. **Accepted ones**: give each thread its verdict now.
2. **Overruled ones**: start one fresh subagent for all of them together, in this workspace. If there are none, start none. Don't change code yourself. Its task says:
   - Call the tool `deliverer_skill` with `implement` and follow it.
   - Each overruled assumption with its commit, the user's answer in full, and what the code has to do instead.
   - The spec is {{spec}}. Where an answer differs from it, the answer counts.
   - The seams in the spec's `Testing Decisions` are confirmed. If it needs another one, it decides, and names the seam and the reason in its commit message and in its result.
   - Its code review covers only its own commits. The fixed point is the commit that this branch is on now: give its full hash. What the review holds the code against is the answers, then the spec.
   - What an answer decides is settled and no assumption.
   - Commit, and don't push. The result names the commit that carries out each answer.
3. **Look at its commits** and make sure that every answer is carried out. Then push this branch, and go on only once you have seen that the push went through. A refused push goes to the user as a question.
4. **Post the assumptions** that these commits recorded, with the same steps as before.
5. **Give each overruled thread its verdict**, with the fix's commit. Until then it stays open, so that an open thread always means unfinished work.
6. **Check the new assumptions** like the first ones and ask about them in another round. Go on until a fix brings none.

If the user changes an answer that they had sent, the new one counts. If the code has to change for it, reopen the thread until that is done, then give it the new verdict. After your report, the code is no longer yours to change: reopen the thread, reply with what the user decided, and leave it open.

## Posting assumptions

{{> post-assumptions}}

## Giving a verdict

Reply in the thread, then resolve it. The reply is one of these two:

    VERDICT: accepted

    <the reason>

    VERDICT: overruled, fixed in <full commit hash>

    <what the code does now, and the reason>

The reason is the user's, in their words, or yours where they gave none. If the user chose another option than you recommended, add a last line: `Recommended was: <the label>`.

{{> answer-thread}}

Leave every comment alone that doesn't begin with `ASSUMPTION`. Don't change the spec, because the threads are the record. Don't mark the PR ready, and don't add labels, files or documentation about this to the repository.

## Reporting

When every assumption has its verdict, every such thread is resolved, and everything is committed and pushed, report the draft as `pr`. Without a forge, report the `branch`.

In your last message, say how many were accepted and how many overruled, or that there were none.

{{> report}}
