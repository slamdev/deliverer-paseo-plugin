# Paseo updates

Only the newest stable Paseo is supported, so the plugin's minimum version rises with every Paseo update. It has no
upper limit, which would switch the plugin off at a Paseo update even where nothing broke.

Dependabot opens up to three pull requests a week, one per group in `.github/dependabot.yml`:

- **`paseo`** raises Paseo's packages. The `sync-paseo` workflow then adds a commit with everything that follows Paseo.
- **`tried-skills`** is handled as `tried-skills.md` says.
- **`everything-else`** raises the rest.

## Reading the Paseo pull request

- **The status named exactly `check`, on the last commit, counts.** The `check (…)` jobs of Dependabot's own commit
  ran before the sync and often fail, because npm refuses a Paseo that needs another Zod version.
- **Runs waiting for approval** are a second copy that GitHub creates for the workflow's commit. Leave them.
- **No such status and a failed `sync-paseo` run**: the sync itself stopped, for example because GitHub did not serve
  Paseo's lockfile. Run it again. If it stops again, the update needs a repair.
- **A green check does not cover Claude.** Before the human merges, play `node dev/whole-run.ts rooms --until spec` on
  the pull request's branch, as `whole-runs.md` says, and post the verdict there as a comment.

## Repairing a failing update

Start only when the human asks. Until then the open, failing pull request is the sign that the plugin is behind, for any
length of time: other work goes on and is released on the older Paseo.

1. **Work in a pull request of your own, from `main`.** Dependabot replaces its own when a newer version appears, and a
   repair pushed there is lost with it.
2. **Take the newest stable Paseo**, npm's `latest`, even one that Dependabot's cooldown still holds back. The live
   Paseo normally runs it already.
3. **Write that version into `package.json` for every `@getpaseo` package, then run `npm run sync-paseo`, then
   `npm ci`**, in this order: installing first fails when the new Paseo needs another Zod version.
4. **Repair until `npm run check` passes**, then play `node dev/whole-run.ts rooms --until spec`.
5. **Finish on that version even if another Paseo appears meanwhile.** Dependabot's next pull request brings that one.
   Once yours is merged, close Dependabot's older pull request if it is still open.

Where the case differs:

- **The repair has to wait**, for example for a bug in Paseo: write the reason on Dependabot's failing pull request and
  leave that open.
- **Dependabot opened no pull request for a Paseo release**: the log of its "Dependabot Updates" run says why. Raise the
  version with the same steps.
- **A failing `everything-else` pull request**: the same steps for the packages it raises, without `sync-paseo` and
  without the run with a real Claude.

## The ignore list

The `ignore` list of `everything-else` in `.github/dependabot.yml` holds two kinds of packages:

- **Those that follow Paseo**: its own, which the `paseo` group raises, and every library that `dev/sync-paseo.ts` sets.
- **Those that have to wait**, because the plugin cannot take the new version yet. Such an entry gets a comment that
  says why, and when to remove it. Paseo itself never waits here: its failing pull request stays open instead.

## When Paseo refuses the plugin

`requires Paseo >=…` means that the plugin update needs a newer Paseo than the one that runs it. The installed version
keeps running. Checking for updates does not warn about this. Wait until Paseo has updated itself, then update the
plugin again.

The minimum applies to the phone's Paseo app too. After an update to a very new Paseo, the phone may not show the panel
until its app has caught up, which took most of a day for one release.
