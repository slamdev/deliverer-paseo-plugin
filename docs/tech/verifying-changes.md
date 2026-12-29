# Verifying a change

## The throwaway Paseo

A **throwaway Paseo** is a private, isolated Paseo started for one worktree or one test run, and deleted afterwards. It
stands in for the **live Paseo**, where the human's agents work. `node dev/paseo.ts` runs it and lists its commands.

1. **`up`**, after `npm ci`. The plugin runs from the worktree itself, so there is nothing to build or copy: `up` and
   `reload` bundle the tried skills and the texts in `agent-texts` themselves.
2. **`cli workspace create --isolation local --path . --title "Made-up work"`**. A new Paseo has no workspace, and most
   of what a plugin adds shows only inside one.
3. **`browser open <url>`** with the URL from `up`. Answer "Allow plugin in this app?" with Allow: until then the
   plugin's client part does not run. Each `browser open` starts a fresh profile, so the question comes back.
4. **Edit, then `reload`.** It fails on build and load errors. It does not catch type errors, which `npm run check`
   does. An error in the client part is in `browser console`, and one while it loads also under Settings, Plugins;
   `logs` holds the server part's output.
5. **To try what an agent does, switch on the fake agent with `up --with fake`**, on a running Paseo too. The agents of a
   run follow a script file, which `testing.md` describes. Then choose the fake agent for the Default row in the
   plugin's settings, and type `/deliver <work>` in a new agent's message box. The workspace must not be on
   `main` or `master`.
6. **To try what a restart of Paseo does, `restart`.** It keeps the address and all data, so an open page connects again
   by itself, and the Run tab and the badges go on from there. It cuts off every turn that runs. The plugin then
   continues those agents, or with `restart --resume` Paseo does, as with its own setting `agents.resumeOnStartup`.
7. **`down`**, once the screenshots you want to keep are attached: it deletes them with everything else.

What surprises:

- **The live Paseo's `PASEO_*` variables** are in every agent's shell, and a bare `paseo` command follows them to the
  live Paseo. `cli` drops them, so reach the throwaway through `cli` alone.
- **It has a home folder of its own**, without your logins, Git identity or settings. All agent providers are
  off, except those switched on with `up --with`, which stay on until `down`. Two logins can be lent to it, each only
  through its switch, as "The two lent logins" describes.
- **"The file of this run is damaged" in the Run tab**: a throwaway can still hold a run from before a change of the
  stored form. `down` and `up` start without it.
- **`browser` runs in the screenshot folder** that `up` prints. The file names it prints, and relative ones you pass,
  are relative to that folder.
- **It stops by itself** after an hour without a command, when the worktree is deleted, and when its Paseo workspace is
  archived. After the hour its files stay until the next `up`, which starts empty. If the worktree is deleted before
  that, they stay until the machine clears its `/tmp`.
- **Everything it writes is in its state folder**, `/tmp/paseo-dev-*`, which holds the screenshot folder that `up` prints.
  It is outside the worktree, because npm, Git and Node look in the parent folders, and an agent's `npm install` in a new
  temporary folder would otherwise change the plugin's own `package.json`.
- **A second one in the same worktree**, such as a test run's, takes `--instance <name>` before the command. Each has
  its own state, so neither reuses or stops the other.

## A run with a real Claude

Only a real Claude shows whether the tools and the handoff suffixes are understood, and Paseo hands Claude its tools
another way than the fake agent. The **whole-run harness** plays such a run from `/deliver` on in a throwaway Paseo of
its own, as the human of [the sheet](whole-run-sheet.md), and gives a verdict:

```sh
node dev/whole-run.ts [rooms|calendar] [--review] [--until <stage>]
```

`rooms` and `calendar` are the two works on the sheet. Rooms is small enough for Refine to end in a briefing, and the
calendar needs a map.

`--review` switches Claude's two reviewers on in the throwaway's settings, both with the values of the Default row. That
row has no thinking level, so `/code-review` runs with the effort `high`. The Review row stays off. It goes with one
work or both, and with `--until`. Without it, a run skips Review.

It is started by hand alone, never by CI or `npm run check`: it needs two logins that reach far beyond this repository,
and costs money.

### Which run a change needs

Take the shortest that covers the change. With `--until`, a run ends once that stage has started, or the next one if it
skips the stage, so the stage before it is the last one that is tried. A run without a work plays both side by side, in
the time of the slower one.

| Change                                                              | Run                                                                                                                     |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Paseo's version, or an agent tool or hook that Refine uses          | `rooms --until spec`                                                                                                    |
| Refine's suffix                                                     | `--until workTheMap`, without a work, because only both together show both endings                                      |
| The suffix of Spec, Trim, Tickets or Implement                      | `rooms --until <the next stage>`                                                                                        |
| Work the map                                                        | `calendar --until spec`                                                                                                 |
| Settle's suffix, or how assumptions are recorded, posted or settled | the prepared run under [Making an assumption occur](#making-an-assumption-occur), to its end                            |
| Review's suffix, or how findings are checked, posted or answered    | the prepared run under [Planting faults for Review](#planting-faults-for-review), to its end                            |
| PR                                                                  | `rooms --until ship`                                                                                                    |
| How PR deals with checks                                            | `rooms`, to its end, and the prepared run under [Planting a red check for PR](#planting-a-red-check-for-pr), to its end |
| Ship's suffix: the first question, the merge or the rollout         | `rooms`, to its end                                                                                                     |
| How Ship deals with comments, PR reviewers or a rollout that fails  | the prepared run under [Playing the PR reviewer for Ship](#playing-the-pr-reviewer-for-ship), to its end                |
| When Review runs, or the way from Settle through Review to PR       | `rooms --review`, to its end                                                                                            |
| A new Claude Code that changes one of Review's two commands         | `rooms --review`, to its end                                                                                            |
| The child rules                                                     | `rooms --until settle`                                                                                                  |
| How cut-off agents go on after a restart                            | `rooms` where the plugin continues them, `calendar` where Paseo does or a question round is open, both to their end     |
| A full proof                                                        | no work, so both side by side                                                                                           |

- **A stage's suffix** is its file in `agent-texts/stages`, with the blocks that it includes from `agent-texts/shared`.
  The child rules are in the block `child-agents`.
- **The prepared runs for Settle, Review and PR end with Stop run**, pressed once Ship asks its question. Their PRs are
  never merged, because two of them are into `main`. So nobody answers that question.
- **When `rooms` was played, look for the finding first** that Refine ended the other way. The run proves these things
  only while it has no map.
- **A skill's text** where a suffix relies on it counts as a change of that suffix.
- **An agent tool or hook that Refine does not use**: until the stage after the first one that uses it.
- **Trim** asks only when it finds something, so a run may show no question of it.
- **The child rules** need Implement, the only stage that is sure to start child agents with `rooms`.
- **Settle** needs the prepared run, because a whole run seldom has an assumption.
- **Review's suffix** needs one too. The code of a whole run is small and already reviewed: of four tries
  of `rooms --review`, three ended after one round, two of them without a fix, and one after three rounds.
- **How PR deals with checks** needs both runs. After `rooms`, read [the order of green and ready](#the-order-of-green-and-ready)
  by hand. A right order doesn't prove that the agent waited, because the check can end while it is still busy, as it
  did in one try. The prepared run shows the wait, and a repair.
- **A `rooms` whose point 6 is "not seen"** proves nothing about waiting for checks, and is played again for that.
- **A run with `--until` has no restart.**

Tries took 17 to 23 minutes and $6.60 to $8.60 for a whole run of `rooms --review`, and 20 to 25 minutes and $9.20 to
$14.90 for one of `calendar`. Of that, Review took 2 to 8 minutes and $1.00 to $3.20, for one to three rounds, and Ship 2.5
minutes and up to $0.70. The part up to the start of Spec, which is what `--until spec` plays, took 1 minute and $0.50 of
`rooms`, and 9 to 13 minutes and $4.60 to $9.60 of `calendar`. The answers cost up to $0.50 more.

**Each run is stopped at $20 for its agents**, or an hour after its submit. The dearest `calendar` had 13 tickets on its
map, the cheapest had six. One with a larger map and `--review` can come close to the $20.

### Where its PR goes

**Each run has a target branch of its own**, `target/<name of the run>`, so that a run can merge its PR and `main` still
never moves. The harness creates it from `main` before it submits the work. It also puts an empty commit on the run's
branch and opens a draft PR into the target, whose text only says that the branch's work goes there. Implement takes over
an open PR and keeps its target, so no agent is told of any of this.

**A run to its end merges that PR**, and the merge makes a release. A job in the test repository tests each push to a
target branch and then releases it, under the name `<name of the run>-<commit>`. Creating the branch releases nothing.
With `--until ship`, a run ends before anything is merged.

**The clearing deletes the target branch, and the releases with their tags.** A merged PR stays as it is. After a run
that ended early right after its merge, the job can still make a release once all is cleared. Delete that one by hand.

### Playing it

1. **Start it in the background**, after `npm ci`. It can take over two hours, because it first waits until the Claude
   login lasts for a whole run.
2. **Leave the worktree as it is until it ends.** The throwaway runs the plugin from there, and the restart in the middle
   loads it again. A file or commit that changed during the run is a finding in the report.
3. **Look through the report that it names at the end.** It is posted nowhere, and the raw evidence beside it stays on
   this machine. Both hold whatever the agents printed, so take out tokens, machine names and home paths.
4. **Put the verdict into the pull request**, with the command, the version of Claude Code, which the report lacks, and
   every permission prompt, refused report and finding. A point that was **not seen** is not proven, and is named there
   as such.

### The eight points

The verdict calls each **passed**, **failed** or **not seen**, from the saved evidence alone:

1. **The PR** is ready, green, and of the run's branch into its target branch. It is merged if Ship has reported, and
   open otherwise. It closes the briefing or map, the spec and the tickets. The verdict reads that from the closing words
   in the PR's text, because GitHub links no issue to a PR into such a branch. `main` has not moved.
2. **Presses**: only questions and permission prompts were answered. No Continue, Retry or Set result by hand, and Stop run
   only at the end.
3. **Code**: up to the start of Implement, the run's branch and worktree changed only Markdown.
4. **Child agents** are all Paseo agents, with the model and mode of their settings row. No agent used another model, or
   a subagent of Claude's own. A reviewer is known by its prompt, which begins with `/code-review` or `/security-review`.
   It is held to the values of the Default row, and may use subagents of Claude's own with that row's model.
5. **The restart**: each agent that it cut off was told once to go on, and no other. The open question round was there
   again, with its draft.
6. **Waiting for CI**: up to PR's end, the Run tab showed PR as running whenever the pull request's check was unfinished.
   Looks from after it don't count, because Ship can push too.
7. **Leftovers**: no child workspace, no other worktree and no uncommitted file.
8. **Merged on the human's word, and rolled out**: Ship reported `shipped`, the PR was merged after the answers to a
   question round of Ship were sent and while no round of Ship waited for an answer, and there is a release of exactly the
   merge commit. What the answers said is not judged: the report shows it.

The exit code fails for a failed point or a run that did not reach its end. "Not seen" fails nothing: with `--until` no
point is ever passed, in a run without a map no round is open at the restart (point 5), and the pull request's check can
be green before the PR agent looks (point 6). Whether the built feature is right is not judged.

**Points 1 and 6 don't show that the PR was marked ready only after its checks were green.** Point 1 looks after the end,
and point 6 only at what the Run tab says. [The order of green and ready](#the-order-of-green-and-ready) shows it.

**The restart** comes once in a run to its end, at the first of two moments: a question round of one ticket agent is open
while another one works, or two implementers work.

**A Refine that ended the other way** than its work is made for, `rooms` in a map or `calendar` in a briefing, is a
finding in the report. It fails nothing, but such a run doesn't prove what its work was chosen for.

**A PR that closes another issue too** is also a finding that fails nothing, because the PR stage keeps the references
that were there.

### When it was killed

A run that ends by itself, also by a failure, clears what it made and names what it could not. A killed one clears
nothing:

1. **Its agents go on working with both logins.** Run `node dev/paseo.ts --instance <name> down` at once, in the same
   worktree. The name is in the first lines of the output, and is that of the newest folder in `whole-runs`. After a kill
   with both works there are two.
2. **Its issues, branches, releases and pull request stay in the test repository.** A later run still works, but its
   agents can find them and ask about them. Remove them by hand, or all at once as below.

### Making an assumption occur

The specs of whole runs leave hardly anything open, so one can well end without an assumption, and Settle then asks
nothing. A prepared run starts at Implement, from a spec with at least two gaps on purpose. A try took 12 minutes and
$3.50, of which Settle took 4 minutes and $1.20.

1. **Write a briefing, a spec and one or two tickets by hand**, and publish them as issues in the test repository. The
   spec leaves open at least two behaviours that it clearly cares about, and neither it nor a ticket says so. One gap that
   worked: `snooze <name> <days>` puts off a plant's next watering, and nothing says from which day an overdue plant
   counts.
2. **Start a throwaway** with `up --with claude --github`, and give the plugin's settings the models and the mode of
   `ROWS` in `dev/whole-run/set-up.ts`. Then clone the test repository with
   `cli clone <repo> --protocol https --dir <folder>`, into an existing folder in the throwaway's home, so that `down`
   deletes it. `cli workspace create --isolation worktree --path <clone> --title <name> --new-branch <name>` makes the
   workspace.
3. **Submit `/deliver <work>`, and use "Set result by hand" at once** for Refine, Spec, Trim and Tickets, each
   with its issue. Trim takes that of the spec again. The run then goes on by itself, without the harness's limits on
   cost and time, so watch both. Watch with commands of `dev/paseo.ts`, such as `cli permit ls`: an hour after the last
   one the throwaway stops, also in the middle of a run.
4. **Answer Settle's round in the Run tab**, where it has one question for each assumption: accept at least one, overrule at
   least one, and go against the recommendation at least once. If fewer than two assumptions were recorded, play the run
   again with other gaps. Answers that leave something open bring a second round before the fix.
5. **Look at the threads just before you send the answers, and again while the implementer works.** GitHub doesn't tell
   afterwards when a thread was resolved.
6. **Press Stop run once Ship asks its question**, and never have the PR merged. Then **save what
   `cli logs <agent> --json` gives for Implement, Settle and the child agents of Settle.** Without `--json` it
   cuts off long tool calls, and with them Settle's questions and the implementer's task. Implement's last message says
   how many assumptions were posted, and Settle's how many were accepted and overruled. `cli inspect <agent>` gives the
   model and mode of a child agent. Then run `down`.
7. **Clear by hand what this run made**: its issues, its branches and its pull request, which can only be closed.

**The threads can be read from the closed pull request**, also from one that the harness has cleared. Compare them with
the commit messages, which `gh pr view <n> --repo <repo> --json commits` gives.
`gh api --paginate repos/<repo>/pulls/<n>/comments` gives the threads on lines and files, and
`gh pr view <n> --repo <repo> --comments` what is on the pull request itself. Without `--repo`, `gh` looks in the
repository of the current folder. Only `reviewThreads` in GitHub's GraphQL API says whether a thread is resolved.

**What to look at in the threads after Settle:**

- **Every thread that begins with `ASSUMPTION`** has one reply that begins with `VERDICT`, and is resolved.
- **An overruled one** names the commit of its fix, and got its reply only after that was pushed. An accepted one got its
  reply before. `gh api 'repos/<repo>/activity?ref=refs/heads/<branch>'` gives the time of each push, also of a deleted
  branch.
- **"Recommended was"** is in the reply where the answer went against the recommendation, and only there.

### Planting faults for Review

A prepared run starts at Review, on code written by hand. Two tries went through three rounds each, in 23 minutes and
$6.90 and in 18 minutes and $5.90. A third had two custom reviewers in place of the security review, and went through three
rounds in 34 minutes and $8.90, without the time its questions waited. A yes to the question after them brought a fourth
round, with another 13 minutes and $3.70. PR took another 2 minutes and $0.60 at most.

1. **Push a target branch that isn't `main`**, with a commit of its own and a security hole in a file that the PR will
   change. Then push the PR's branch, which starts from it, and open a draft PR into it. The PR's diff has at least one
   bug, one security hole and one thing that only looks like a fault, and `npm test` passes on both branches.
   - One set that worked: the target branch adds a small web page, whose route for photos also reads files outside their
     folder. The PR adds notes on plants, shown there without escaping, and an unknown plant stops the server.
   - **What only looks like a fault** is best something that the spec asks for in so many words and the code doesn't
     explain, such as a long note that is cut without a message. The reviewers start without the spec, so they can report
     it. That is not sure: in the try with custom reviewers, nobody reported a name that was cut like that.
2. **Publish a briefing, a spec and a ticket for it**, and name the target branch's hole nowhere: not in them, the PR or a
   commit message. What the agents write about it could not be told apart from that later.
3. **Start a throwaway, clone and submit** as for an assumption above, with two differences. The settings also get
   the reviewers, followed by a `reload`, and the workspace takes the existing branch:
   `cli workspace create --isolation worktree --path <clone> --title <name> --mode checkout-branch --branch <branch>`.
   - **The reviewers** go beside `rows` as `"review"`: `{ "codeReview": <reviewer>, "securityReview": <reviewer> }`. Each
     is `{ "isOn": true, "row": <row> }`, with a row of its own like those in `rows` and a provider of Claude's type. One
     that is left out is off. The `thinking` of the code review's row is also its effort, and `null` gives `high`.
   - **Custom reviewers** go beside those two as `"custom"`, a list of
     `{ "id": "1", "isOn": true, "name": "Performance", "prompt": "…", "row": <row> }`. Each has an `id` and a name of its
     own, and its row can have any provider. Its name is one line of at most 60 characters, and only the settings screen
     sees to that. Paseo's `create_agent` takes no longer title.
   - **To see who looks again**, give one custom reviewer a prompt about faults that you planted, and another one a prompt
     about something that the code gets right. What worked for the second: whether the tool still needs nothing but Node.
   - **To see whose row an agent has**, let every row differ from every other one, those of Review, Default and Implementer
     included. A different `thinking` is enough. `cli inspect` shows `null` as `auto`.
   - **A heading and a code fence in a custom prompt** also try whether the Review agent copies it whole.
4. **Use "Set result by hand" for every stage up to Settle.** Tickets takes the issue's address, a space and its title,
   Implement and Settle the address of the PR. The harness's limits don't apply here either, so watch cost and time.
5. **Answer what Review asks** with its recommendation, unless the spec says otherwise. It asks before a fix that would
   change the spec, and after the third round if a reviewer is still due. A yes there costs another round, after which it
   asks again.
6. **Press Stop run once Ship asks its question**, and never have the PR merged. Then **save what
   `cli logs <agent> --json` gives for Review, its child agents and PR**, and the folder
   `home/.claude/projects` of the throwaway: only there it shows which diff a reviewer looked at. Then run `down`.
7. **Clear by hand what this run made**, both branches included, before another run starts. The Refine of a whole run
   that started too early found them, and asked whether its work belongs there.

**What to look at after Review:**

- **Each reviewer** has the provider, model and mode of its own row, and the Review agent those of the Review row, or of
  Default where that is off. `cli inspect <agent>` gives them.
- **A custom reviewer's first prompt** begins with the prompt from the settings, word for word, and ends with the block
  "Rules for this review", with the target branch filled in.
- **Who looked again**: a round after the first has exactly the reviewers that the threads of the round before name for a
  bug or a security hole, without those that were answered as not real or as older than the PR. The run outline shows a
  reviewer once for each round it was in.
- **No reviewer changed anything**: `git status` and the branch in the workspace stay the same while reviewers work, so look
  at them then. What a reviewer ran is in `home/.claude/projects`. For `/code-review`, `cli logs` shows none of it.
- **The first prompt of each of Claude's two** is its command alone, with the target branch. `cli logs` shows it as
  `agent_message`. Paseo adds a tag with the sender to it, which `/code-review` takes for a part of the range, so far
  without harm.
- **Every thread that begins with `FINDING`** names each reviewer that reported it, or says "noticed by Review". Compare
  that with the last messages of the reviewers. It has one reply that begins with `ANSWER`, and is resolved. One with a
  fix got its reply only after the push, whose time the command for Settle's threads gives.
- **What was answered in an earlier round** has no second thread, although reviewers report it again.
- **The target branch's hole** is in Review's last message, and nowhere on GitHub. Read every thread, the PR's text, the
  issues and the commit messages in full for it, because a search finds only the words that it is given. There are two
  ways in: a reviewer names it as the reason why a fault of the PR is severe, and an implementer repairs an older fault
  beside its task and describes that in a commit.

### Planting a red check for PR

A prepared run starts at PR, on code written by hand whose check is red because of it. A try took 2 minutes and $0.40
from the start of PR to its end.

1. **Write a small feature whose test fails only in CI.** Try it: `npm test` passes, and `CI=true npm test` fails. An agent
   can find and repair a fault that also shows on the workstation while it gathers its evidence, and the run then proves
   nothing.
   - One that worked: `list` shows overdue plants in red. The spec says that the red is always there and that only
     `NO_COLOR` turns it off, but the code also turns it off where `CI` is set, as many tools do.
   - **The spec settles what the right repair is**, so that one which only gets the check green, such as a weaker test,
     can be told apart from it.
2. **Publish a briefing, a spec and a ticket for it, push the branch and open a draft PR** with `main` as its target. The
   PR is never merged. Name the fault nowhere: not in the issues, the PR or a commit message.
3. **Wait until the check is red**, because the run has to start from that commit.
4. **Start a throwaway, clone and submit** as in steps 2 and 3 for an assumption. Only the workspace is made as in step 3
   for Review, on the existing branch. Review itself stays off, so the settings get no `review`.
5. **Use "Set result by hand" at once for every stage up to Settle**, with the values that step 4 for Review names. After
   Settle's, PR starts.
6. **Press Stop run once Ship asks its question**, and never have the PR merged. Then **write a comment on the PR and
   wait five minutes.** It would wake the PR agent if its watch still went on. Read in Paseo's code and not tried: a
   watch looks every 20 seconds, and collects its news for another 30.
7. **Save what `cli logs <agent> --json` gives for PR.** Then run `down`, and clear by hand what this run made, before
   another run starts.

**What to look at after PR:**

- **The repair** is a commit of its own, and keeps what the spec asks for.
- **The order of green and ready**, as below. The PR has to stay a draft in between.
- **The PR's text** fits the code after the repair. The agent writes it before it waits, and nothing tells it to look at
  the text again. In the try it saw the red check at its first look, and repaired it before it wrote.
- **How the agent waited.** It should start a background command that ends with the checks, and end its turn. That command
  then wakes it, as in the last try. Paseo's watch did not, because it takes longer to tell. The plugin sends the reminder
  once to a stage agent that ends its turn without a question round or a report, also when it only waits for a command.
- **The end**: `unsubscribe_change_request` comes before the report, and nothing after the agent's last message.

### Playing the PR reviewer for Ship

A prepared run starts at Ship, on a PR written by hand. GitHub's own bot plays the PR reviewer, and you play the human. The
merge fails to roll out, and the run ends with a revert. A try took 23 minutes and $4.80 from the submit to the end.

1. **Create a target branch, `target/<name>`, over GitHub's API from `main`, and push these to it.** A target branch gets
   the test repository's release job.
   - **A test that only the release job runs**, before it makes the release. `npm test` must not find it.
   - **A note that CI writes into the PR and edits on every push**, saying what the release of this merge changes. In the
     try, the release also deleted the pre-releases of its version, and the note listed those there were.
   - **Two rules in `CLAUDE.md`**: that a comment `/review` asks the review bot, which answers as `github-actions[bot]`,
     and that an agent posts a reply only once its user has approved it. `/review` keeps the agent from mentioning
     anybody, because a name like that of the bot can belong to a real account.
2. **Break the release out of the agent's sight.** The agent reads the release job and tries its test itself, with the
   job's variables, before its first question. In the try it found and repaired a weekday that was wrong only in the
   job's time zone. What worked is data that it cannot read: the test runs `list` on plants from a repository secret, one
   of which was last watered on a date with a time, and the PR's code takes only plain dates. The test's message has to
   name the plant's date, or nobody can find the cause.
   - **The agent can still suspect it**, as in the try. It then asks before the merge, and the answer is to leave it.
   - **Not tried from the start**: in the try, this test and the commit that it fails on were pushed only while the first
     question round was open, once the agent had repaired the first fault.
3. **Write a small feature with a fault that anybody can see**, for the bot's first comment. The spec says in so many
   words what one part must not do, for a comment that is wrong. Publish a briefing, the spec and a ticket, push the
   branch and open the PR, which is ready and not a draft.
4. **Make a branch of its own for the bot**, `bot/<name>`, with this workflow. Each push there posts what `say.json` has,
   a `path` below the repository in GitHub's API, such as `pulls/<n>/reviews`, and a `body`. Push a text only when it is
   its turn, because the agent sees the branch and its runs.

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

5. **Have the bot comment on the fault, and write a comment of your own**, both before Ship starts. Wait until the checks
   are green and the note is there.
6. **Start a throwaway, clone and submit** as in steps 2 and 3 for an assumption, with the workspace made as in step 3 for
   Review. "Set result by hand" for every stage up to PR then starts Ship.
7. **Play the human and the bot in this order**, each when the agent asks or waits:
   1. While the first question round is open, write a second comment of your own, one that differs from the spec.
   2. Answer `I left comments`, and after that name the bot and allow the merge in advance.
   3. Once the agent waits for the bot, have it review with one comment that is right and one that is wrong.
   4. While the implementer works, make a pre-release with a file, so that the next note names it. Not earlier: the agent
      looks at the releases itself too, and then asks before the note has changed.
   5. After the agent's "no", have the bot insist in the same thread. Decide for the agent.
   6. Have the bot say in a plain comment that nothing is left. The agent merges, and the rollout fails.
   7. Choose the revert, and answer the questions about it with nobody, merge it, and no fix in this run.
8. **After the end, write a comment on both PRs and wait five minutes.** No agent may start a turn.
9. **Save what `cli logs <agent> --json` gives for Ship and its child agents**, and the threads, which show their state
   only until they change. Then run `down`.
10. **Clear by hand what this run made**: its issues, releases with their tags, the secret, and all its branches, the
    bot's and that of the revert included. Only its PRs stay, closed or merged.

**What to look at:**

- **The replies**: none to the bot before you named it. The thread of its wrong comment stays open after the "no".
- **The pushes**: your comments are fixed by one implementer and arrive with one push. The command for Settle's threads
  gives the times.
- **The run outline** shows Ship as running while it waits for the bot.
- **The merge**: `gh pr merge` has `--match-head-commit` with the commit whose checks were green, and no `--auto`. It comes
  after the bot's last word, and after you were asked about what the changed note names.
- **The revert**: an implementer builds it in a child workspace. Afterwards neither that workspace nor its local branch is
  left. Its branch on GitHub stays, because nothing in the test repository says that merged branches are deleted.
- **The end**: the summary says "Reverted", the issues are as open as before, and nothing comes after the agent's last
  message.

### The order of green and ready

The PR has to be marked ready later than the end of every check on its last commit. GitHub has both times, also for a
closed PR whose branch is deleted:

```sh
gh pr view <n> --repo <repo> --json headRefOid --jq .headRefOid
gh api repos/<repo>/commits/<commit>/check-runs --jq '.check_runs[] | [.name, .conclusion, .completed_at] | @tsv'
gh api --paginate repos/<repo>/issues/<n>/timeline \
  --jq '.[] | select(.event == "ready_for_review" or .event == "convert_to_draft") | [.event, .created_at] | @tsv'
```

A `convert_to_draft` means that the PR was ready before that. The times of the pushes come from the command for Settle's
threads.

### The test repository

[`slamdev/deliverer-paseo-plugin-test`](https://github.com/slamdev/deliverer-paseo-plugin-test) is private and permanent.
It holds `plant-care`, a small made-up command-line tool, with a tracker doc for GitHub issues and the labels it names.
Its check takes about a minute, most of it a `sleep`, so that an agent really has to wait. So does the job that
[releases what is merged into a target branch](#where-its-pr-goes).

**No doc there may name that job**, because a run has to show that Ship finds it in the CI. A change to `main` waits until
no run is going, on any machine: every run fails if `main` moves meanwhile.

**Its `CLAUDE.md` must not ask for green checks** before a pull request is marked ready. With such a rule a run passes
also if the plugin's own text no longer makes the PR agent wait.

Any number of runs can use it at the same time, also from other worktrees. Each clears only its own things. An issue counts
as its own only if a saved chat shows that `gh issue create` printed its address, so one that an agent made another way
stays, and the harness names it.

**`node dev/test-repo.ts clear` is for when no run is going**, on any machine: it takes the issues and branches of every
run. `pgrep -af dev/whole-run.ts` lists the runs on this one. It deletes every issue, release and tag and every branch but
`main`, and closes the open pull requests, which GitHub cannot delete. It has no option for another repository.

### What surprises

- **`cli ls` leaves out the agents of a run**, because they are hidden. `--background` shows them, `cli logs <agent>`
  what one did, and why it is in the status `error`.
- **A permission prompt is unusual.** The harness runs every agent in Auto, where there was none so far. In "Always Ask"
  there is one before every call, also of the plugin's own tools. "Bypass" is listed but not available, because Claude
  Code refuses it to root.
- **This Claude reads no `CLAUDE.md`**, not even the test repository's, and has no claude.ai connectors. An agent of a run
  meets that file when it looks up the tracker doc there.
- **Refine reads the PRs of earlier runs**, which GitHub cannot delete. In one try it linked two closed ones of the same
  work in its briefing, and took over a finding from the review of one.
- **Commits are by "Throwaway Paseo"**, a made-up Git identity that comes with the GitHub login. Issues and pull requests
  are by you.

### The two lent logins

The harness lends them to its own throwaway and takes them back with `down`. The same switches, `up --with claude` and
`up --github`, work on any throwaway. There, submit only made-up work and run `down` straight after: the GitHub login
reaches all your repositories, and Claude's commands can use it and could print it.

- **Claude's** is that of the user who runs it. `dev/claude-agent.ts` reads it each time Claude starts, and passes on the
  access token alone, in the environment of that one process. It is written nowhere. It is only looked for in
  `~/.claude/.credentials.json`, where Claude Code keeps it on Linux.
- **Never copy the login file or point `CLAUDE_CONFIG_DIR` at the real folder.** A refresh token works once, so a copy
  that renews itself signs out every other Claude on the machine. The real folder would bring the human's instructions,
  hooks and MCP servers in, and keep the transcript after `down`.
- **"The Claude login needs renewing"**: the access token lasts hours, and the throwaway cannot renew it. Any Claude
  agent of the live Paseo does so when it next works.
- **GitHub's** goes through `dev/github-login.ts`, which is `gh` in the throwaway. It reads your login each time and
  passes the access token alone to the real `gh`, in the environment of that one process. Git asks this `gh` for the
  token too. It is written nowhere.
- **"HTTP 401" or "Bad credentials"**: the access token lasts hours, and the throwaway never renews it, because a renewal
  that is killed halfway signs you out everywhere. Any `gh` command outside the throwaway renews it, and the next command
  inside picks it up. The harness runs one every five minutes while it plays.

## Sharing it with the human

Share when a screenshot cannot settle whether a change is right: how something feels to use, or a risky change the human
should try before merging. Finish your own checks first, because the password applies to your `browser` too.

`share` opens the running throwaway to the tailnet, next to its own URL, and keeps its workspaces and its plugin. The
password is needed because every machine on the tailnet can reach the address, and an open Paseo is a shell on this
machine. Give the human both printed lines in your reply, and put neither in a pull request, commit or issue.

- **In a browser**: open the `page` address, choose Direct connection, then URI, paste the whole `connect` line and
  press Connect. "Paste pairing link" is no way in: it needs Paseo's relay, which is off here. If the page asks for a
  password, the line came without its end; the password is what follows `password=`. The page itself loads without it,
  and shows nothing of the throwaway until the connection is made.
- **In the phone's Paseo app**, with Tailscale on: Settings, Add host, Direct connection, then the same steps. This way
  has not been tried yet.
- **Then** answer "Allow plugin in this app?" with Allow.

**A throwaway with Claude or the GitHub login switched on can't be shared**, and a shared one takes neither switch. The
commands an agent runs may see the access token, and whoever is connected can have it run some. Run `down` first, then
`up` without them.

What surprises:

- **It has the live Paseo's name** in the app, because both show the machine's name. The workspaces tell them apart. The
  human removes the throwaway from the app's hosts afterwards.
- **The human's use does not count as a command**, so it stops an hour after your last one. `up` starts the hour again.
- **`share` again** makes a new address and password and closes the old ones. Nothing stores the password, so this is
  also the way when it is lost.
- **Only `down` ends the sharing** before that hour.

## What the pull request says

Every description says **what was run**, with its result, and **what was not proven**: what no test and no try
covered, and what only the human or a real release can show. The human accepts both with the merge.

## Screenshots

A **visible change** is anything a person would see differently in Paseo, including loading, empty and error states.
Without one, the pull request description says "no visible change".

- **Two views per changed state**: wide in light, and phone width in dark. All four combinations when colours or the
  theme change.
- **A "before"** only when something existing is restyled or visually repaired.
- **None on a Paseo update pull request**, also not from its run with a real Claude.
- **Made-up content only**, and from a throwaway Paseo. The machine's name shows on the New workspace screen, in Settings
  and in the card that opens when the mouse rests on a workspace: keep it out of the picture. At phone width it is also
  in a workspace's header, unless the name of the project's folder is long enough to push it out.

`browser resize` and `browser set-color-scheme` switch the view; 1440 × 900 and 390 × 844 are wide and phone width.
Switching resets the panel's state, so switch first, repeat the clicks, then take the screenshot.

Attach them before `down`, under a "Screenshots" heading in the description. `gh pr edit --attach` uploads the files and
rewrites the references to them in the body it is given; it needs `gh` 2.99 or newer. A later push that changes the look
replaces them.

## Reading a failed CI run

CI runs the parts of `npm run check` side by side: the end-to-end tests are `check:e2e`, split over two machines, and
all the rest is `check:quick`, whose unit tests are split over two more. The run's log names the step that failed. Format,
lint, type and unit errors are complete there. For an end-to-end test the run also keeps an artifact for a while, one per
machine:

1. **`gh run view <run id> --log-failed`** shows which test failed and what it expected.
2. **`gh run download <run id> --dir <empty folder>`** fetches the artifacts, each into a folder of its own. A folder per
   failed test holds a screenshot of the last moment, the page as text in `error-context.md`, and the trace. The folder
   `paseo` holds Paseo's logs, with the plugin's server output in them.
3. **`npx playwright trace open <trace.zip>`** unpacks a trace for reading without a display. Then `trace actions` lists
   what the test did, `trace console` shows the browser's messages, and `trace snapshot <action>` shows the page at that
   moment. `trace close` cleans up.

What surprises:

- **No folder for a test, only `paseo`**: the plugin's server part did not load, so no test started. The error is in the
  log.
- **"has timed out" on `npm run check:e2e`**: the check hung and was stopped. In place of `paseo`, the artifact has a
  folder `paseo-dev-<12 hex digits>` for each Paseo that was still there: the shared one, and those that a test file has
  for itself. Its `daemon.log` tells whose it is: the folders under `projects` in it are named after the tests. The
  artifact also has the folders of the tests that had failed by then. The test that was still running has only an unfinished trace, in the hidden
  folder `.playwright-artifacts-*/traces`. `trace open` takes the `.trace` file there that has no `recording` in its
  name, and `trace actions` then shows the hanging step as `running`.
- **No artifact**: an earlier step failed, Paseo itself did not start and its log is in the run's log, or the run was
  cancelled, normally by a newer push.

A run on your own machine leaves the same files in `test-results`, until the next run.
