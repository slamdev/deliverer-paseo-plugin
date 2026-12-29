# Releasing

Every merge to `main` is a release, because Paseo installs the newest commit of `main`, whatever its tags say. The
`check` workflow runs again on the merged commit and, once green, gives it the next version as a tag and a GitHub
release.

- **The version exists only in the tag and the release.** `package.json` stays at `0.0.0`, and there is no changelog.
  The number counts up by one, however large the change.
- **Keep every tag, also a bad release's.** The next number comes from the highest tag, so a deleted one can be given to
  another commit.

## Updating the live Paseo

Only when the human says so.

1. **Check that the newest commit of `main` is released**: after `git fetch origin --tags`,
   `git tag --points-at origin/main` prints a version. If it prints nothing, the commit's check is still running or has
   failed, and an update would install it all the same: wait, or go to [A red `main`](#a-red-main).
2. **`paseo plugin update deliverer --yes`**. Where the plugin is not installed yet:
   `paseo plugin install git:slamdev/deliverer-paseo-plugin`.
3. **Check the commit** that `paseo plugin ls deliverer` shows as the revision: it is the one from step 1. Tell the
   human its version.
4. **If the update changes UI**, ask the human to look at the Run tab in the phone's Paseo app, which no test and no
   agent reaches. Give them the way: open the workspace, then the menu at the top left, the magnifying glass at its
   bottom, and "Open Deliverer". A Run tab opened on the desktop is not in the phone's tab list.

When an update fails, the version before it keeps running. For `requires Paseo >=…`, follow "When Paseo refuses the
plugin" in `paseo-updates.md`.

Repair an installation in place, with an update or `paseo plugin reload deliverer`: `paseo plugin remove` deletes the
human's settings.

## A red `main`

The commit has no release, and the next green merge releases everything since the last one.

- **The cause is in the repo**, a flaky test included: open a pull request that repairs or reverts it, and tell the
  human to merge that one before any other.
- **The cause is outside the repo**, for example an outage at GitHub: start the failed run again.

## A bad release

Open a pull request that reverts it. Its merge is a new release, installed like any other. Going back changes only the
code: a run that the bad version stored in a newer format stays an unreadable run until a version that knows the format
is installed.

If that cannot wait, and the human says so, go back at once:

```sh
paseo plugin update deliverer --ref <older tag>
```

Then tell the human that Paseo goes on offering the bad version until the revert is merged, and that "Update all"
installs it again.

## Stored data

The plugin's data folder outlives every update, and going back has to stay possible. So a change to what is stored has
to work in both directions: this version reads what older ones wrote, and older ones cope with what this one writes.

A run is one file, `runs/<workspace id>.json`, with a format number, `FORMAT` in `server/run-store.ts`:

- **The number stays for a new optional field**, which older versions ignore and keep when they write the file.
  Optional, because their files lack it.
- **The number goes up for whatever older versions would reject or misread**: a new value in a field they know, for
  example another way for a turn to end, or any change to a run's stages. Without a new number they call the file
  damaged, instead of asking for an update.

A new format comes with:

1. **A conversion from the format before it**, added to the chain of earlier ones, which are never deleted. After a
   change to the stages, it says where every unfinished run lands.
2. **A test of that conversion** on a stored example of the old format.
3. **A late write**: a run is written in the new format only when it next changes, after a copy of its old file is made.

What never changes:

- **The file of an unreadable run**, so that a version that can read it finds it as it was.
- **A copy of skills**, `skills/<hash>.json`. It is named after its content, and the agents of old runs still read it.
  It has no format number, so every later version has to read it as it is.
- **The names of the plugin's agent tools**, because agents that already work were told the old ones.
