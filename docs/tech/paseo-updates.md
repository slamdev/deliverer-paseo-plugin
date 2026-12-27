# Paseo updates

Dependabot opens three pull requests a week. One raises Paseo's packages, and the `sync-paseo` workflow then adds a
commit with everything that follows Paseo. One raises the tried skills, as `tried-skills.md` describes. The third raises
everything else. Only the newest stable Paseo is supported: the plugin's minimum version rises with every Paseo update.
There is no upper limit, because it would switch the plugin off at a Paseo update even where nothing broke.

## Reading the Paseo pull request

- **The `check` status on the last commit counts.** The check on Dependabot's own commit runs before the sync and often
  fails, because npm refuses a Paseo that needs another Zod version.
- **Runs waiting for approval** next to that status are a second copy that GitHub creates for the workflow's commit.
  Leave them.
- **No `check` status and a failed `sync-paseo` run**: the sync itself stopped, for example because GitHub did not serve
  Paseo's lockfile. Run it again. If it stops again, repair it as below.
- **A green check does not cover Claude.** The comment there asks for `node dev/whole-run.ts simple --until spec`, which
  never runs in CI. `verifying-changes.md` says what to report of it.

## Repairing a failing update

The human decides when, and asks an agent. Until then the open, failing pull request is the only sign that the plugin is
behind. That is allowed for any length of time: other work goes on and is released on the older Paseo.

1. **Work in a pull request of your own, from `main`.** Dependabot replaces its pull request when a newer version
   appears, and a repair pushed there is lost with it.
2. **Take the newest stable Paseo**, even one that Dependabot still holds back. The live Paseo normally runs it
   already.
3. **Write that version into `package.json` for every `@getpaseo` package, then run `npm run sync-paseo`, then
   `npm ci`.** Installing first fails when the new Paseo needs another Zod version.
4. **Repair, and follow the normal rules**, `node dev/whole-run.ts simple --until spec` included.
5. **Finish it even if another Paseo appears meanwhile.** Dependabot's next pull request brings that one. Once yours is
   merged, close Dependabot's older pull request if it is still open.

If the repair has to wait, for example for a bug in Paseo, write the reason on Dependabot's failing pull request and
leave that open.

If Dependabot opens no pull request for a Paseo release, its log on GitHub says why. The same steps raise it by hand.

A failing "everything else" pull request is repaired the same way, without the sync and the run with a
real Claude.

## The ignore list

`.github/dependabot.yml` ignores packages for two reasons:

- **They follow Paseo.** These are the libraries `dev/sync-paseo.ts` sets.
- **They have to wait**, because the plugin cannot take the new version yet. Such an entry gets a comment that says why,
  and when to remove it. Paseo itself never goes on the list: its failing pull request stays open instead.

## When Paseo is too old for the plugin

A plugin update can need a newer Paseo than the one that runs it. Paseo then refuses the update with
`requires Paseo >=…` and keeps the installed version running. Checking for updates does not warn about this. Wait until
Paseo has updated itself, then update the plugin again.

The minimum applies to the phone's Paseo app too. After an update to a very new Paseo, the phone may not show the panel
until its app has caught up, which took most of a day for one release.
