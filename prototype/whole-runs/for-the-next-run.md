# For the next run (from the Simple run)

The Simple run took 11 min 41 s and $3.63. Question rounds came every 15 to 60 s, so have the scripts ready before you submit.

## Before you submit

- **Claude login**: an agent keeps the access token it started with. The one renewed on 2026-12-26 at 21:39 UTC lasts until about 05:38 UTC. `simple/scripts/login-fresh.sh` waits for a fresh one if less than 70 minutes are left.
- **GitHub login: this one is close.** The access token in use ends at **23:05:39 UTC** on 2026-12-26, and the throwaway never renews it. If your hour goes past that, renew it first: any `gh` command outside the throwaway does so once it is about to end. If agents get "HTTP 401", run one outside.
- Clear the test repository. It now holds issues 5 to 9, the branch `rooms` and the open PR 10. PRs can't be deleted, so expect a closed PR 10 as well.

## Wrong or missing in the brief and the docs

- **The workspace's button in the sidebar** is called "Rooms, Pull request #4" if a closed PR once used the same branch name. Search with `/^Name(,|$)/`, not for the exact name.
- **"An open page connects again by itself" after `restart` is wrong for the plugin.** The Run tab shows "Could not load the run. Plugin stopped: deliverer", and the sidebar badge stays frozen. Take the screenshot, then `page.reload()` (the workspace and Run tab come back). If you restart while a question round is open, reload before you look for the round.
  It is already recorded as a fault. What is new for you: whether the open round is there again after the reload, which the Simple run could not show.
- **Point 6 was not seen.** Implement's last implementer had already waited for CI, so the check was green when the PR agent began. Start `watch-ci.mjs` early all the same. If it happens again, say "not seen".
- `cli inspect` loses `CostUsd` for agents from before a restart. `usage()` in `lib.mjs` reads the transcripts instead and matched it to the cent.

## Scripts, in `simple/scripts/`

Copy the folder to `complex/scripts/`: they write into the folder above themselves. Set `WT` to your worktree first (`export WT=$PWD`). They expect the default instance and one run. Make `shots/`, `run-states/`, `copies/` and `logs/` beside `scripts/`.

| Script | What it does |
|---|---|
| `drive.mjs '<js>'` | runs Playwright code in the throwaway's page, with `page`, `runTab` and `outline` |
| `shot.sh <name>` | screenshot into `shots/` |
| `step.mjs <kind> <did> <sawDone> [--judge <why>]` | a line in `steps.jsonl` |
| `recorder.mjs` | in the background for the whole run: every version of the stored run, agent states, permission prompts, cost. Start it with `nohup setsid`, and stop it by its PID from `pgrep -f recorder.mjs` (`$!` is setsid's own) |
| `wait-for.mjs [child] [command]` | returns at the next question round, report, stage change, failure or prompt, or at $14 or 57 minutes, at the latest after 9.5 minutes. Needs `submitted-at` with the ISO time of the submit |
| `round.mjs` | prints the open round in full |
| `answer.mjs <answers.json>` | answers it in the Run tab, takes screenshots, writes `rounds.json` and the step |
| `restart.mjs` | waits for two implementers in a turn, restarts, counts who was continued. **For another moment change the loop at its top** |
| `watch-ci.mjs` | point 6, side by side every 3 to 4 s |
| `code-check.sh <when>` | point 3. **It looks for the worktree `rooms` and the branch `rooms`: change both** |
| `look.mjs`, `numbers.mjs` | after the run, from `logs/`: `cli logs` and `cli inspect` of every agent as `<7 characters>.json` and `.inspect.json` |
| `comment.mjs` | fills `comment.template.md` |

Not covered, because a Simple run has no such case:

- **Several agents with open rounds at once** (Work the map). `answer.mjs` takes the last agent with an open round, but answers in the chat that the Run tab shows. Open that agent's chat first, by its button in the run outline.
- **`watch-ci.mjs` looks for the button `/^Rooms(,|$)/`.** Change it to your workspace's name.
- In `wait-for.mjs`, a ticket agent shows as `workTheMap:<id>` without its title. `numbers.mjs` names all of them by stage.
