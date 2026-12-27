# The tried skills

The plugin ships one commit of `mattpocock/skills`, as the Git submodule `vendor/skills`. The server part cannot read
files beside its code, so `dev/bundle-skills.ts` turns the 13 skills a run uses, and every file they link to, into
`server/skills.generated.json`. That file is bundled with the code, and Git ignores it. The commit alone also goes to
`shared/tried-commit.generated.json`, for the settings screen.

## After a clone

`npm ci`, and nothing else. `npm run check`, CI and the throwaway Paseo fetch the submodule and write the file
themselves, in a new worktree too. The first time needs the network. Run `npm run bundle-skills` before a type check or a
unit test on its own in a worktree where none of them has run yet. The type check also needs
`npm run bundle-agent-texts`, which packs `agent-texts` the same way, without the network. Tests pack that folder
themselves.

An installation from Git runs the same script through `build` in `paseo-plugin.json`. Paseo skips that step for a plugin
loaded from a worktree.

What surprises:

- **The script checks out the commit that Git's index names**, because a pull or a switch of branches leaves the
  submodule at the old one. To try another commit, check it out in `vendor/skills` and `git add vendor/skills` first,
  or the script goes back to the recorded one.
- **`git worktree remove` refuses a worktree that has the submodule**, even a clean one, unless it gets `--force`. Look
  for uncommitted work first.

## What a run works with

- **Each agent keeps the skills it started with**, also when the plugin is updated under it. What it needs is copied to
  `skills` in the plugin's data folder, because Paseo deletes the old version's folder. The next stage gets those of the
  installed version. A copy is named after its content, so runs with the same skills share one. Nothing deletes a copy.
- **A directory of the human's own** takes the place of the tried skills when the settings name one. It is laid out like
  `mattpocock/skills`: `skills/engineering/tdd/SKILL.md`. It is copied once, when the run starts, and serves every stage.
  To try a change to a skill, edit it there and start a new run.
- **Such a directory is not tried**: nothing checks its text against the handoff suffixes, and the Run tab says so. Only
  a missing skill or linked file refuses the start.

## When the script stops

It names the skill or the linked file that is missing. An installation or update from Git then fails, and the version
before it keeps running. Upstream renamed, moved or deleted something: find out what in its history, then change the
list in `shared/skills.ts` and whatever relies on the old name. Links inside code are examples, and are skipped.

## The weekly pull request

Dependabot raises the submodule to the newest commit of upstream's `main`, in a pull request of its own. The check shows
only that no file is missing, and that every sentence which a handoff suffix in `agent-texts/stages` quotes is still in
its skill. Any other changed sentence fails nothing. Whether the new text still fits the suffixes takes a reader, because
each suffix overrules what it quotes. So before the human merges, an agent compares the two:

1. **Get the change**: `gh pr checkout <number>`, `npm run bundle-skills`, then
   `git diff --submodule=diff origin/main...HEAD -- vendor/skills`. Only the 13 skills and the files they link to count.
2. **Read the changed text against every handoff suffix in `agent-texts/stages` and every block in
   `agent-texts/shared`**, also those of other stages: several stages use the same skill. The blocks overrule skills too,
   such as the child rules in `child-agents.md`, `user.md` and `tracker.md`. A clash is a sentence that a suffix quotes
   and that is gone or reworded, a new instruction that a suffix contradicts or does not cover, or a renamed skill or
   file.
3. **Write a comment on the pull request**: for each changed skill, what changed in meaning, and what clashes, quoting
   both sides. When nothing changed in the 13 skills, or nothing clashes, it says that.

A clash is repaired in a pull request of your own, from `main`, which raises the submodule and changes the suffix
together: a commit pushed to Dependabot's is lost when it replaces that. It needs a run with a real Claude,
up to the stage that `verifying-changes.md` names for this change. The pull request may stay open for any length of
time, because the shipped skills go on working.
