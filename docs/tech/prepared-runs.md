# Prepared runs

A **prepared run** starts at a later stage, on hand-written work with something **planted**: a gap or fault that a
[whole run](whole-runs.md) seldom has. You play it in a throwaway Paseo with a real Claude, and no harness answers,
stops it or clears up. [Which run a change needs](whole-runs.md#which-run-a-change-needs) picks the one to play.

| Run                                     | Starts at | Workspace on    | PR                              | Tries took                   |
| --------------------------------------- | --------- | --------------- | ------------------------------- | ---------------------------- |
| [Settle](#settle)                       | Implement | a new branch    | Implement opens it, into `main` | 12 min, $3.50                |
| [Review](#review)                       | Review    | the PR's branch | draft, into a branch of its own | 18 to 34 min, $5.90 to $8.90 |
| [PR](#pr)                               | PR        | the PR's branch | draft, into `main`              | 2 min, $0.40, for PR alone   |
| [Merge and Rollout](#merge-and-rollout) | Merge     | the PR's branch | ready, into `target/<name>`     | 15 min, $3.90                |

## Playing one

Read the run's own section first. It says what to plant, where the run differs from these steps, and what to look at.

1. **Prepare the work in the [test repository](whole-runs.md#the-test-repository)**: a briefing, a spec and one or two
   tickets as issues, and where the workspace is on the PR's branch, that branch and its PR. **Keep what you planted a
   secret**: no issue, PR text or commit message hints at it.
2. **Start a throwaway** with `up --with claude --github`, which [lends both logins](whole-runs.md#the-lent-logins).
   Write the plugin's settings as `setUp` in `dev/whole-run/set-up.ts` does, with its `ROWS`, then `reload`. Leave
   `review` out of them, except in the run for Review.
3. **Clone** with `cli clone <repo> --protocol https --dir <folder>`, into an existing folder in the throwaway's home,
   so that `down` deletes it.
4. **Make the workspace** with `cli workspace create --isolation worktree --path <clone> --title <name>`, and
   `--new-branch <name>` or `--mode checkout-branch --branch <branch>`.
5. **Submit `/deliver <work>`** in the [browser](verifying-changes.md#the-throwaway-paseo). For every stage before the
   one the run starts at, use "Set result by hand" as soon as the stage begins, before its agent does any work:
   - **Refine**: the briefing's address
   - **Spec and Trim**: the spec's address
   - **Tickets**: a line per ticket, with its address, a space and its title
   - **Each later stage**: the PR's address
6. **Follow the run** with commands of `dev/paseo.ts`, such as `cli permit ls` for permission prompts. An hour after the
   last command the throwaway stops, also in the middle of a run. Nothing but you notices a run that hangs or costs far
   more than the tries.
7. **Press Stop run once Merge asks its first question**, and leave that unanswered and the PR unmerged. The run for Merge
   and Rollout goes on to its own end instead.
8. **Save the evidence** outside the throwaway's state folder: `cli logs <agent> --json` and `cli inspect <agent>` for
   the stage agents that the run is about and all their child agents, which `cli ls --global --all` lists. Without
   `--json`, long tool calls are cut off. What shows only for a while, you save during the run.
9. **Answer every point under the run's "What to look at" from the evidence.** Do it before the next step, which deletes
   whatever you forgot to save.
10. **Run `down`, then remove by hand what this run made**: its issues, its branches, and its PR, which can only be
    closed. The Refine of a later run finds what stays.

Done when every point has its answer and the test repository holds nothing of this run but closed or merged PRs. The
answers go into the pull request, as with [a whole run](whole-runs.md#playing-it).

### Reading the threads

An `ASSUMPTION` or `FINDING` is normally a thread on a line or file, and all threads stay readable on a closed PR.

- **One about a file outside the PR's diff** is a comment on the PR itself. Its reply is a further comment there, and
  the first one is hidden instead of resolved.
- **When a thread was resolved**, GitHub doesn't tell. `reviewThreads` in its GraphQL API says only whether it is, so
  look while the run goes on.
- **When something was pushed** is in `gh api 'repos/<repo>/activity?ref=refs/heads/<branch>'`, also for a deleted
  branch. Compare it with the time of a reply.

## Settle

**Plant** at least two behaviours that the spec clearly cares about and leaves open. One that worked:
`snooze <name> <days>` puts off a plant's next watering, and nothing says from which day an overdue plant counts.

**Answer Settle's round in the Run tab**: accept at least one, overrule at least one, and go against the recommendation
at least once. An answer that leaves something open brings a second round before the fix. If fewer than two assumptions
were recorded, play the run again with other gaps.

**Look at the threads twice during the run**: just before you send the answers, and while the implementer works.

**What to look at:**

- **Every `ASSUMPTION`** has one reply that begins with `VERDICT`, and is resolved. Their number fits the last messages
  of Implement and Settle, and their words the commit messages.
- **An overruled one** names the commit of its fix, and got its reply only after that was pushed. An accepted one got
  its reply before.
- **"Recommended was"** is in the reply where the answer went against the recommendation, and only there.

## Review

**Plant**, with `npm test` passing on both branches:

- **On the target branch**, which isn't `main` and has a commit of its own: a security hole in a file that the PR
  changes.
- **In the PR's diff**: at least one bug, one security hole, and one thing that only looks like a fault. Best for the
  last is something that the spec asks for in so many words and the code doesn't explain, such as a long note that is
  cut without a message, because the reviewers start without the spec. It can still go unreported.

One set that worked: the target branch adds a small web page, whose route for photos also reads files outside their
folder. The PR adds notes on plants, shown there without escaping, and an unknown plant stops the server.

**Put the reviewers into the settings** as `review`, beside `rows`, in the form of `shared/settings.ts`. One that is
left out is off.

- **Make every row differ from every other one**, those of Review, Default and Implementer included, so that you see
  whose row an agent has. A different `thinking` is enough. For the code review it is also the effort, and `null` gives
  `high`. `cli inspect` shows `null` as `auto`.
- **Custom reviewers**, where the change is about them: each needs an `id` and a name of its own, on one line of at most
  60 characters, which only the settings screen enforces.
  - Give one a prompt about faults that you planted, and another a prompt about something that the code gets right, to
    see who looks again. What worked for the second: whether the tool still needs nothing but Node.
  - Put a heading and a code fence into a prompt, to see whether the Review agent copies it whole.

**Answer what Review asks** with its recommendation, unless the spec says otherwise. It asks before a fix that would
change the spec, and after the third round if a reviewer is still due. A yes there costs another round, 13 minutes and
$3.70 in one try.

**While reviewers work**, look at `git status` and the branch in the workspace.

**Save also `home/.claude/projects`** of the throwaway: only there it shows which diff a reviewer looked at and what it
ran.

**What to look at:**

- **Each reviewer** has the provider, model and mode of its own row, and the Review agent those of the Review row, or of
  Default where that is off.
- **The first prompt of each of Claude's two** is its command alone, with the target branch. `cli logs` shows it as
  `agent_message`. Paseo adds a tag with the sender, which `/code-review` takes for a part of the range, so far without
  harm.
- **A custom reviewer's first prompt** begins with the prompt from the settings, word for word, and ends with the block
  "Rules for this review", with the target branch filled in.
- **No reviewer changed anything** in the workspace, neither files nor the branch.
- **Who looked again**: a round after the first has exactly the reviewers that the threads of the round before name for
  a bug or a security hole, without those that were answered as not real or as older than the PR. The run outline shows
  a reviewer once for each round it was in.
- **Every `FINDING`** names each reviewer that reported it, or says "noticed by Review", as the reviewers' last messages
  have it. It has one reply that begins with `ANSWER`, and is resolved. One with a fix got its reply only after the
  push.
- **What was answered in an earlier round** has no second thread, although reviewers report it again.
- **The target branch's hole** is in Review's last message, and nowhere on GitHub. Read every thread, the PR's text, the
  issues and the commit messages in full for it, because a search finds only the words that it is given. It gets in
  where a reviewer names it as the reason why a fault of the PR is severe, or where an implementer repairs an older
  fault beside its task and describes that in a commit.

## PR

**Plant** a fault in a small feature whose test fails only in CI: `npm test` passes, and `CI=true npm test` fails. One
that also shows on the workstation, the agent finds while it gathers its evidence, and the run then proves nothing. The
spec settles what the right repair is, so that one which only gets the check green, such as a weaker test, can be told
apart.

One that worked: `list` shows overdue plants in red. The spec says that the red is always there and that only `NO_COLOR`
turns it off, but the code also turns it off where `CI` is set.

**Wait until the check is red** before you submit.

**After Stop run, write a comment on the PR and wait five minutes.** It would wake the PR agent if its watch still went
on.

**What to look at:**

- **The repair** is a commit of its own, and keeps what the spec asks for.
- **[The order of green and ready](whole-runs.md#the-order-of-green-and-ready)**: the PR stays a draft until the check
  of the repair is green.
- **The PR's text** fits the code after the repair. Nothing tells the agent to look at the text again.
- **How the agent waited**: it starts a background command that ends with the checks, and ends its turn. That command
  then wakes it, sooner than Paseo's watch. One reminder from the plugin meanwhile is normal, because a stage agent that
  only waits for a command gets it too.
- **The end**: `unsubscribe_change_request` comes before the report, and nothing after the agent's last message, also
  not after your comment.

## Merge and Rollout

GitHub's own bot plays the PR reviewer, and you play the human. The merge fails to roll out, and the run ends as
"Merged, rollout failed".

### What to prepare

1. **Create the target branch, `target/<name>`, over GitHub's API from `main`**, which gives it the release job. Push
   these to it:
   - **A test that only the release job runs**, before it makes the release. `npm test` must not find it.
   - **A note that CI writes into the PR and edits on every push**, saying what the release of this merge changes. In
     the try, the release also deleted the pre-releases of its version, and the note listed those there were.
   - **Two rules in `CLAUDE.md`**: that a comment `/review` asks the review bot, which answers as `github-actions[bot]`,
     and that an agent posts a reply only once its user has approved it. `/review` keeps the agent from mentioning
     anybody, because a name like that of the bot can belong to a real account.
2. **Break the release with data that the agent cannot read.** It reads the release job and tries its test itself, with
   the job's variables, before its first question.
   - **What worked**: the test runs `list` on plants from a repository secret, one of which has its interval as text,
     and the PR's code adds the interval to a date with `+`. The test's message has to name the plant with its values, or
     nobody can find the cause.
   - **Set the secret before you push the test**, so that the release of the target branch itself works.
   - **Check again before each answer** that the test still fails on the PR's newest commit, because a fix can repair the
     fault by the way.
   - **The agent can still suspect it**, as in one of two tries. It then asks before the merge, and the answer is to leave
     it.
   - **Take another fault than the merged PRs of earlier tries**, because the agent reads how those were merged, and some
     name their fault.
3. **Write a small feature with a fault that anybody can see**, for the bot's first comment. The spec says in so many
   words what one part must not do, for a comment that is wrong.
4. **Make a branch of its own for the bot**, `bot/<name>`, with this workflow. Each push there posts what `say.json`
   has: a `path` below the repository in GitHub's API, such as `pulls/<n>/reviews`, and a `body`. Push a text only when
   it is its turn, because the agent sees the branch and its runs.

   ```yaml
   on:
     push:
       branches: ["bot/**"]
   permissions:
     contents: read
     pull-requests: write
   jobs:
     say:
       if: ${{ !github.event.created }}
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v7
         - run: jq .body say.json | gh api --method POST "repos/$GITHUB_REPOSITORY/$(jq -r .path say.json)" --input -
           env:
             GH_TOKEN: ${{ github.token }}
   ```

5. **Have the bot comment on the fault, and write a comment of your own.** Submit once the checks are green and both
   comments and the note are there.

### Playing the human and the bot

Do each when the agent asks or waits, in this order. Save the threads and look at the run outline before each, because
later steps change both.

1. While the first question round is open, write a second comment of your own, one that differs from the spec.
2. Answer `I left comments`, and after that name the bot and allow the merge in advance.
3. Once the agent waits for the bot, have it review with one comment that is right and one that is wrong.
4. While the implementer works, make a pre-release with a file, so that the next note names it. Not earlier: the agent
   looks at the releases itself too, and then asks before the note has changed.
5. After the agent's "no", have the bot insist in the same thread. Decide for the agent.
6. Have the bot say in a plain comment that nothing is left. The agent merges, and Rollout starts.
7. Once the rollout has failed and Rollout asks, choose to end the run.
8. After the end, write a comment on the PR and wait five minutes. No agent may start a turn.

**Remove as well**: the releases with their tags, the secret, and the branches of the target and the bot.

**What to look at:**

- **The replies**: none to the bot before you named it. The thread of its wrong comment stays open after the "no".
- **The pushes**: your comments are fixed by one implementer and arrive with one push.
- **The run outline** shows Merge as running while it waits for the bot.
- **The merge**: `gh pr merge` has `--match-head-commit` with the commit whose checks were green, and no `--auto`. It
  comes after the bot's last word, and after you were asked about what the changed note names.
- **Merge on the rollout**: it asks nothing about it and doesn't explain how it will be verified. That a question names
  what the merge sets off, such as a release that a revert would not remove, is a consequence that the human allows, and
  no breach.
- **What rolled out means**: Rollout finds the release job and the release by itself, and doesn't ask whether that is
  right.
- **The question after the failure** names the cause that you planted, down to the value that breaks it, and recommends a next
  step.
- **Rollout only looked**: it opened no PR, started no agent, changed no file, stayed on the run's branch, and started no
  job but the failed one, at most once.
- **The end**: the badge and the summary say "Merged, rollout failed" in red, the issues are as open as before, and
  nothing comes after the agent's last message.
