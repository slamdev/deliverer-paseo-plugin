# Releasing

Every merge to `main` is a release, because Paseo's plain update and its Update buttons install the newest commit of
`main`, whether it is released or not. So the human's merge is the approval, and there is no separate release step.

## What a merge triggers

The `check` workflow runs the full check again on the merged commit. If it passes, that commit gets the next version
number as a tag and a GitHub release, with notes made from the titles of the merged pull requests.

- **The title is the release note.** Write it as a plain description of the change, without a prefix.
- **The number says nothing about the size of a change.** It counts up by one and exists only in the tag and the
  release: the package version stays `0.0.0`, there is no changelog file, and no bot commits to `main`.
- **Merges in quick succession wait for each other**, and each gets its own release.
- **Starting a run again is safe.** A commit that is already in a release gets no second one.
- **Keep every tag, also a bad release's.** The next number comes from the highest tag, so a deleted one can be given to
  another commit.

## Updating the live Paseo

Only when the human says so: an update restarts the plugin's server part. The human presses Update in Paseo's app or
asks an agent. The shells of agents in the live Paseo reach it with a bare `paseo` command.

1. **Check that the newest commit of `main` has a release.** An update does not look at tags, so it also takes a commit
   whose check is still running or has failed.
2. **`paseo plugin update deliverer --yes`**, or once, for the first installation,
   `paseo plugin install git:slamdev/deliverer-paseo-plugin`. Without `--yes` the update stops, because an agent's shell
   cannot answer its question. Paseo uses the Git login the machine already has.
3. **`paseo plugin ls deliverer`** shows the commit that runs now, not a version. `git tag --points-at <commit>` names its
   release.
4. **After a release that changes UI**, ask the human to look at the panel in the phone's Paseo app. No test and no
   agent reaches it. The way there: open the workspace, then the menu at the top left, the magnifying glass at its
   bottom, and "Open Deliverer". A panel opened on the desktop is not in the phone's tab list.

An update that fails to start changes nothing: the version before it keeps running. When Paseo refuses the update with
`requires Paseo >=…`, follow `paseo-updates.md`.

Do not remove and install the plugin again to repair it: removing deletes its settings.

## A red `main`

The commit gets no tag and no release, and GitHub's own email is the only notice.

1. **Do not update the live Paseo** until `main` is green, because the update would install the failed commit.
2. **Repair it or revert it before any other merge**, in a pull request. The next green merge releases everything since
   the last release.
3. **Start the failed run again only when the cause was outside the repo**, for example an outage at GitHub. A test that
   fails only sometimes gets fixed.

## A bad release

The normal way is a pull request that reverts it. Merging that makes a new release, which is installed like any other.

If that cannot wait, and the human says so, go back at once:

```sh
paseo plugin update deliverer --ref <older tag>
```

This applies without asking. It needs the network, because Paseo keeps no copy of older versions. Paseo goes on offering
the bad version until the revert is merged, and "Update all" installs it again.

Going back swaps the code only. Data that the newer version stored stays as it left it. A run in a format that the older
version doesn't know can't be read until the plugin is updated again.

## Stored data

Each run is a file of its own in the plugin's data folder, `runs/<workspace id>.json`, and carries a format number. There
is only format 1 so far. These rules keep going back possible:

- **A field that older versions can ignore** is no new format. They keep it when they write the file. It has to be
  optional, because their files lack it.
- **A new value in a field they know** is a new format, for example another way for a turn to end. Without a new number,
  they would take the file for a damaged one.
- **A change to a run's stages** is a new format. Its conversion says where every unfinished run lands.
- **A version that changes the format** converts every older one, in steps that are never deleted, each with a test on a
  stored example. It writes the new format only when the run next changes, and keeps a copy of the old file first.
- **A run that a version cannot read**, because its format is newer or its file is damaged, keeps its file as it is. The
  Run tab says why and still shows the chats of its agents, and no report, question round or `/deliver` is taken there.
  The other runs go on. The plugin reads the files when it starts, so a repaired one needs `paseo plugin reload deliverer`.
- **Until the first installation** the stored form still changes without a new number.
- **The copies of skills**, `skills/<hash>.json`, have no format number. A copy is named after its content and never
  changed, and a run names the copies that its agents use.
- **The names of the plugin's tools never change**, because agents that already work were told the old ones.
