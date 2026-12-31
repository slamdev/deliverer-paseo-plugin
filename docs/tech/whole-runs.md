# Whole runs with a real Claude

The **whole-run harness** plays a run from `/deliver` on in a throwaway Paseo of its own, answers as the human of
[the sheet](whole-run-sheet.md), and gives a verdict:

```sh
node dev/whole-run.ts [rooms|calendar] [--review] [--until <stage>]
```

`rooms` is small enough for Refine to end in a briefing, `calendar` needs a map. Without a work, both are played side by
side. `--review` switches Claude's two reviewers on; without it a run skips Review.

When a change needs a run, start it without asking the human. CI and `npm run check` never start one: it costs money and
[lends two logins](#the-lent-logins) that reach far beyond this repository.

## Which run a change needs

Take the shortest run that covers the whole change. `--until <stage>` ends it once that stage has started, or the next
one if the run skips it, so the last stage tried is the one before. Without it, a run goes to its end.

| Change                                                                            | Run                                                                                                         |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Paseo's version, or an agent tool or hook that Refine uses                        | `rooms --until spec`                                                                                        |
| Another agent tool or hook                                                        | `rooms --until <the stage after the first that uses it>`                                                    |
| Refine's suffix                                                                   | `--until workTheMap` without a work, because only both show both endings                                    |
| Where or how Refine writes into an existing issue                                 | `--until workTheMap`, and by hand with `--github` from issues in the test repository                        |
| The suffix of Spec, Trim, Tickets or Implement                                    | `rooms --until <the next stage>`                                                                            |
| Work the map                                                                      | `calendar --until spec`                                                                                     |
| The child rules                                                                   | `rooms --until settle`                                                                                      |
| Settle's suffix, or how assumptions are recorded, posted or settled               | [prepared run for Settle](prepared-runs.md#settle)                                                          |
| Review's suffix, or how findings are checked, posted or answered                  | [prepared run for Review](prepared-runs.md#review)                                                          |
| When Review runs, the way from Settle through Review to PR                        | `rooms --review`                                                                                            |
| A new Claude Code that changes `/code-review` or `/security-review`               | `rooms --review`                                                                                            |
| How PR deals with checks                                                          | `rooms`, and [prepared run for PR](prepared-runs.md#pr)                                                     |
| Anything else in PR's suffix                                                      | `rooms --until merge`                                                                                       |
| Merge's first question, or the merge                                              | `rooms`                                                                                                     |
| How Merge deals with comments and PR reviewers                                    | [prepared run for Merge and Rollout](prepared-runs.md#merge-and-rollout)                                    |
| A rollout that arrives or fails                                                   | `rooms` if it arrives, [prepared run for Merge and Rollout](prepared-runs.md#merge-and-rollout) if it fails |
| How cut-off agents go on after a restart                                          | `rooms` if the plugin continues them, `calendar` if Paseo does or a question round is open                  |
| The text for Continue, Retry, a changed answer, the reminder or an unreadable run | by hand, or name it as not proven in the pull request                                                       |
| A full proof                                                                      | no work, so both                                                                                            |

- **A stage's suffix** is its file in `agent-texts/stages` with the blocks it includes from `agent-texts/shared`. The
  child rules are in the block `child-agents`. A skill's text that a suffix relies on counts as that suffix.
- **Both works of the harness are typed as text**, so none of its runs writes into an existing issue. The cases to try by
  hand: an issue with a body, one that already holds a briefing, and an edit to the issue during the conversation.
- **Trim asks only when it finds something**, so a run may show no question of it.
- **A restart happens only in a run to its end.**
- **By hand** means in a throwaway Paseo with `up --with claude`, where you bring about the moment that sends the text.
  The harness never presses Continue or Retry or changes an answer, and no run reliably brings about the other two.

| Tries                   | Took         | Cost           |
| ----------------------- | ------------ | -------------- |
| `rooms --until spec`    | 1 min        | $0.50          |
| `rooms`                 | 11 to 15 min | $4.50 to 5.80  |
| `rooms --review`        | 17 to 23 min | $6.60 to 8.60  |
| `calendar --until spec` | 9 to 13 min  | $4.60 to 9.60  |
| `calendar`              | 17 to 25 min | $7.10 to 14.90 |

The harness stops a run once its agents have cost $20, or an hour after its submit. A `calendar` with a large map and
`--review` can come close to the $20.

## Playing it

1. **Run `npm ci`, then start the harness in the background with the longest timeout.** It can first wait over an hour,
   until the Claude login can be renewed to last for a whole run. If it gets killed, also by the timeout, do
   [what a killed run needs](#when-it-was-killed) at once.
2. **Leave this worktree untouched until it ends**, and work elsewhere meanwhile: the throwaway runs the plugin from
   here, and the restart in the middle loads it again. A file or commit that changed is a finding in the report.
3. **Read the whole report** that it names at the end, by [the rules below](#reading-the-verdict).
4. **Look at what you changed.** The verdict doesn't judge it. Find the agents that got the changed text or tool in
   `evidence/agents.json` beside the report, and read in `evidence/chats/<id>.json` what each did with it. Done when you
   can say so for every one of them.
5. **Put the outcome into the pull request**: the command, `claude --version`, which the report lacks, what step 4
   showed, each point's outcome, and every permission prompt, refused report and finding. Name a point that was not seen
   as not proven. The report and chats quote whatever the agents printed, so take out tokens, machine names and home
   paths.

## Reading the verdict

The verdict calls each of nine points **passed**, **failed** or **not seen**, and says what showed it. A failed point,
or a run that did not reach its end or its `--until`, fails the exit code. What the outcomes don't tell:

- **"Not seen" fails nothing, and proves nothing.** With `--until`, no point ever passes.
- **The finding that Refine ended in a map, or in a briefing, against what the work is made for** fails nothing either,
  but the run did not prove what the work was chosen for. Play it again.
- **Point 5, the restart**, passes only with a question round open at the restart, which takes a run with a map. The
  restart comes when a round of one ticket agent is open while another one works, or when two implementers work.
- **Point 6, waiting for CI**, is not seen when the check was green before the PR agent looked. Where the change is
  about checks, play the run again.
- **Points 1 and 6 don't show that the PR waited for green** before it was marked ready.
  [The order of green and ready](#the-order-of-green-and-ready) does.
- **Point 9, the workspace's name**, compares three things: the title that Spec reported, that of its issue right after
  the report, without a leading "Spec:", and the workspace's name at the end. They stand in `evidence/stored-run.json`,
  `published-spec.json` and `leftovers.json`. A run whose spec can't be read on GitHub ends early.
- **Whether the built feature is right, and what the answers said**, no point judges. The report shows the answers.

### The order of green and ready

The PR has to be marked ready later than the end of every check on its last commit. GitHub has both times, also for a
closed PR whose branch is deleted:

```sh
gh pr view <n> --repo <repo> --json headRefOid --jq .headRefOid
gh api repos/<repo>/commits/<commit>/check-runs --jq '.check_runs[] | [.name, .conclusion, .completed_at] | @tsv'
gh api --paginate repos/<repo>/issues/<n>/timeline \
  --jq '.[] | select(.event == "ready_for_review" or .event == "convert_to_draft") | [.event, .created_at] | @tsv'
```

A `convert_to_draft` means that the PR was ready before that. A right order alone doesn't prove that the agent waited,
because the check can end while it is still busy. The prepared run for PR shows the wait.

## When it was killed

A run that ends by itself, also by a failure, clears what it made and names what it could not. A killed one clears
nothing:

1. **Its agents go on working with both logins.** Run `node dev/paseo.ts --instance <name> down` at once, in the same
   worktree. The name is in the first lines of the output, and is that of the newest folder in `whole-runs`. With both
   works there are two.
2. **Its issues, branches, releases and pull request stay in the test repository**, where the agents of later runs can
   find them and ask about them. Remove them by hand, or all at once with [`clear`](#the-test-repository).

## The lent logins

The harness lends the human's Claude and GitHub logins to its throwaway, and takes them back with `down`.
`up --with claude` and `up --github` do the same on any throwaway. There, submit only made-up work and run `down`
straight after: the GitHub login reaches all the human's repositories, and Claude's commands can use it and could print
it.

- **Lend a login only through these two switches.** A copy of Claude's login file signs out every other Claude on the
  machine once it renews itself, because a refresh token works once. `CLAUDE_CONFIG_DIR` on the real folder would bring
  in the human's instructions, hooks and MCP servers, and keep the transcript after `down`.
- **Both lend an access token that lasts hours** and that the throwaway never renews. On "The Claude login needs
  renewing", send any prompt to a Claude outside it. On "HTTP 401" or "Bad credentials", run any `gh` command outside
  it, and the next command inside picks the new token up.

## The test repository

[`slamdev/deliverer-paseo-plugin-test`](https://github.com/slamdev/deliverer-paseo-plugin-test) is public and
permanent. It holds `plant-care`, a small made-up command-line tool. Everybody can read what a run leaves there, the logs
of its jobs and its closed PRs included, so submit only made-up work.

**Its `main` never moves during a run.** Each run gets a target branch of its own, `target/<name of the run>`, and a
draft PR into it, which Implement takes over. The merge makes a release: a job tests each push to a target branch, then
releases it as `<name of the run>-<commit>`.

Any number of runs can use it at the same time. Each clears only its own things, and names what stays. Remove by hand:

- **An issue that no saved chat shows being created** with `gh issue create`. The harness names it.
- **A release after a run that ended early right after its merge**, as `--until rollout` does: the job can
  still make it once all is cleared, so the harness doesn't name it.

**Run `node dev/test-repo.ts clear` only when no run is going**, on any machine: it deletes every issue, release and tag
and every branch but `main`, and closes the open pull requests, which GitHub cannot delete. `pgrep -af dev/whole-run.ts`
lists the runs on this machine. Only the human knows of others.

Changing the repository itself:

- **Wait until no run is going**, as for `clear`: every run fails if `main` moves meanwhile.
- **Keep its docs quiet about the release job**, because a run has to show that Rollout finds it in the CI.
- **Keep any rule to wait for green checks out of its `CLAUDE.md`.** With one, a run passes also if the plugin's own
  text no longer makes the PR agent wait.
- **Keep the `sleep` in its check and its release job**, so that an agent really has to wait.

## What surprises

- **`cli ls` leaves out the agents of a run**, because they are hidden. While a run goes on,
  `node dev/paseo.ts --instance <name> cli ls --all` shows them, archived ones too, and `cli logs <agent>` says what one
  did, and why it is in the status `error`.
- **A permission prompt is unusual.** The harness runs every agent in Auto, where there was none so far. In "Always Ask"
  there is one before every call, also of the plugin's own tools. "Bypass" is listed but not available.
- **No `CLAUDE.md` is loaded for this Claude**, not even the test repository's, and it has no claude.ai connectors. An
  agent of a run meets that file only when it looks up the tracker doc there.
- **Refine reads the PRs of earlier runs.** In one try it linked two closed ones of the same work in its briefing, and
  took over a finding from the review of one.
