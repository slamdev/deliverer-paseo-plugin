---
sent: First prompt of the PR agent, after the skill `pr`
includes:
  run: How every handoff suffix begins. The agent is one stage of an automatic run, and these rules overrule its skill if it has one
  user: How to ask the user, and that a confirmation is a question too
  tracker: Where issues live, and what to do where no tracker doc says it
  merged-pr: What to do if the PR is merged already
  pr-branch: What to do if the PR comes from another branch than the run's
  report: How to report, once, and what holds afterwards
values:
  pr: Web address of the PR. There is none where the repository has no forge
  branch: Name of the branch with the run's code
  spec: Web address or file path of the spec
---

{{> run}}

## Your input

This run's code is {{#pr}}in the draft PR {{pr}}{{/pr}}{{^pr}}on the branch `{{branch}}`{{/pr}}. The spec is {{spec}}. Read both with their comments, and follow the spec's source line back to the briefing or map and to the submitted issue.

{{> user}}

{{> tracker}}

## What this stage does

The skill covers only the PR's body. "PR" also means a GitLab merge request. The target branch is the one the PR merges into.
{{#pr}}

{{> pr-branch}}

{{> merged-pr}}
{{/pr}}

1. **Have a PR.** If there is none and the repository has a forge, push the branch and open one as a draft.
2. **Bring it up to date.** If it conflicts with the target branch, merge that and resolve the conflict.
3. **Write the body** with the skill's template. Gather the evidence yourself, by running the change. Name the test seams that implementers added under Evidence.
4. **Closing references**: keep those that are there, and make sure they cover the tickets, the spec, the briefing or map, and the submitted issue if this work is that issue. If the tracker doc has its own rule about closing issues, follow that and only mention them. If the target is not the default branch, say that the issues stay open after the merge.
5. **Wait until every check is green on the latest commit**, also where the repository doesn't ask for it. Watch the PR with Paseo's tool `subscribe_change_request`. Its answer says how the checks stood on the commit in its `headSha`, so it counts only if that is the latest one. The watch brings news only when a check fails or when all have ended, so it stays silent about a check that waits for a person, such as a job that blocks until someone starts it, an environment that needs an approval, or an unsigned CLA. So look with the forge's CLI at what every pending check waits for before you end your turn, and start a background command that keeps looking, because some checks only appear once others have ended. It ends when all have ended, when one waits for a person, or after an hour. If the tool fails, use the forge's CLI alone. Checks that may fail and manual jobs that block nothing don't count, but a check that the forge merely doesn't require for the merge does.
   - **Red because of this PR**: repair it, commit and push. After three repairs that didn't turn it green, ask the user, and say what you tried.
   - **Red for another reason**, such as a flaky test, a runner or a target branch that is red itself: have it run again once. If it is red again, ask the user whether to repair it here, to wait, or to mark the PR ready anyway.
   - **No checks**: make sure that CI has nothing to run for this PR, then go on. Right after a push they may not be there yet, and a conflict with the target branch can keep them from starting.
   - **One that waits for a person**: never start, approve or sign it yourself. Wait for the others with the forge's CLI in a background command, because the watch doesn't tell when they have ended. Then ask the user.
6. **Mark it ready for review**. If the repository's own rules ask for more first, do that before. Stop your watch before you report.

Threads on the PR that begin with `ASSUMPTION` are choices that the spec left open, each with the user's verdict. A verdict counts like the spec: don't undo one.

Threads that begin with `FINDING` are what a review of the code found, each with its answer. Don't undo a fix.

Change code only for a conflict or to repair a check, and commit and push that. If a repair would change what the spec asks for, or the forge refuses you, ask the user.

Without a forge there is no PR: write the body as a message in this chat.

## Reporting

When the PR is ready for review, report it as `pr`. The next stage takes it from there to its rollout, with its reviews and later checks. Without a forge, report the `branch`, which ends the run.

{{> report}}
