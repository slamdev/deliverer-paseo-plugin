# The tried skills

The plugin ships one commit of `mattpocock/skills`, the Git submodule `vendor/skills`. The server part cannot read files
beside its code, so `npm run bundle` packs the 13 skills a run uses, listed in `shared/skills.ts`, and every file they
link to into `server/skills.generated.json`. Git ignores that file and the other `*.generated.json` it writes.

## When a generated file is missing or stale

Run `npm run bundle`. `npm run check`, CI and the throwaway Paseo do it themselves, so only a type check or a test on
its own needs it: in a new worktree, and after a pull, merge or switch of branches that moves `vendor/skills`. It
fetches the submodule where needed, which takes the network.

- **To try another commit**, check it out in `vendor/skills` and `git add vendor/skills` before bundling. The script
  checks out the commit that Git's index names, so without the `git add` it goes back to the recorded one.
- **`git worktree remove` refuses a worktree that has the submodule**, even a clean one, unless it gets `--force`. Look
  for uncommitted work first.

## When the script stops

`The skills lack …` names each skill or linked file that upstream renamed, moved or deleted. Find out which in the
history of `vendor/skills`, change the list in `shared/skills.ts`, then search `server/stages`, `agent-texts` and
`tests` for the old name.

## The weekly pull request

Dependabot raises the submodule to the newest commit of upstream's `main`. A green check shows only that no file is
missing, and that each stage's `SKILL.md` still has the words its handoff suffix
[quotes](agent-texts.md#quotes-from-the-skill). Whether the new text still fits what the plugin tells its agents takes a
reader, so an agent compares the two before the human merges:

1. **Get the change**: `gh pr checkout <number>`, `npm run bundle`, then
   `git diff --submodule=diff origin/main...HEAD -- vendor/skills`. Only the files of the 13 skills that
   `server/skills.generated.json` holds count.
2. **Hold every changed sentence against all of `agent-texts/stages` and `agent-texts/shared`**, whichever stage the
   skill belongs to: several stages use the same skill, and the shared blocks overrule skills too. A **clash** is
   any of:
   - a sentence that a suffix or block quotes or paraphrases, and that is gone or means something else;
   - a new instruction that a suffix or block contradicts, or that a run needs overruled and none does;
   - a name of a skill or file that a suffix or block uses, and that changed;
   - a new call to a skill outside the 13, which the plugin gives no agent and no check notices.
3. **Comment on the pull request**: for each changed skill of the 13, what changed in meaning, and each clash with both
   sides quoted. Where none of them changed, or nothing clashes, the comment says so.

**Repair a clash in a pull request of your own, from `main`**, which raises the submodule and changes the agent text
together: Dependabot replaces its own, and a commit pushed there is lost with it. The repair needs
[a run with a real Claude](whole-runs.md#which-run-a-change-needs). Until it is merged, Dependabot's can stay
open for any length of time, because the shipped skills go on working.

## What a run works with

- **Each agent keeps the skills it started with**, also when the plugin is updated under it. They are copied to `skills`
  in the plugin's data folder, because Paseo deletes the old version's folder. The next stage gets those of the
  installed version. A later version still has to read [these copies](releasing.md#stored-data).
- **A local directory as the skills source** is laid out like `mattpocock/skills`, as in
  `skills/engineering/tdd/SKILL.md`. It is copied once, when the run starts, and serves every stage. So a changed skill
  shows only in a new run.
- **Such a directory is not tried**: a missing skill or linked file refuses the start, but nothing checks its text
  against the handoff suffixes.
