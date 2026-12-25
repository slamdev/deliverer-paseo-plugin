# Private releases a Paseo daemon can install and update

Research for [Private releases a Paseo daemon can install and update](https://github.com/slamdev/deliverer-paseo-plugin/issues/5),
done on 2026-12-25. It recommends; the choice belongs to
[Release channel and versioning](https://github.com/slamdev/deliverer-paseo-plugin/issues/9).

**Evidence.** Behaviour marked (G1), (N2) and so on was run on released Paseo 0.22.4 by
[`prove.sh`](private-releases/prove.sh), in an isolated daemon with throwaway Git repositories and local npm registries;
the output is in [`prove.log`](private-releases/prove.log). Source links point at getpaseo/paseo `51e8c22`, a few days
after 0.22.4. npm and GitHub facts come from their official docs, read on the same day.

## Answer

While the repo is private, release through **Git**: it is free, reveals nothing, needs no new secret in CI or on the
workstation, and rolls back with one command. The known weakness, that an ordinary update takes the newest commit of
the default branch, has a way around it: `paseo plugin update` accepts `--ref`. Have the release workflow tag
`vX.Y.Z` and move a `release` branch to that tag. Then:

```bash
paseo plugin install git:slamdev/deliverer-paseo-plugin --ref release   # once
paseo plugin update deliver --ref release                               # next release (--check only previews)
paseo plugin update deliver --ref v0.1.0                                # back to an older one
```

The rule to keep: **never update it without `--ref`**. The plain command, `--all`, and the update buttons in Paseo's
app all go to the newest commit of `main`, released or not.

Public npm is the natural channel once the repo is public, not before: the package would publish the plugin's source.

## The options

| | Git, `--ref` | npm, public package | npm, private package | GitHub Packages |
|---|---|---|---|---|
| Cost | none | none | $7 a month | none up to 500 MB stored and 1 GB downloaded a month |
| Reveals while the repo is private | nothing | the plugin's full source, README and versions | nothing | nothing |
| CI needs | the workflow's own `GITHUB_TOKEN` | trusted publishing, no secret | trusted publishing, no secret | the workflow's own `GITHUB_TOKEN` |
| Daemon host needs | the `gh` login it already has | nothing | npm token with read access, in `~/.npmrc` | classic personal access token with `read:packages`, in `~/.npmrc` |
| Plain `update` | newest commit of `main` | next release | next release | next release |
| Update to the next release | `--ref release` | plain `update` | plain `update` | plain `update` |
| Go back | `--ref vX.Y.Z` | `--version X.Y.Z` | `--version X.Y.Z` | `--version X.Y.Z` |
| App's update buttons | wrong: offer `main` | right | right | right |
| Repo goes public | same source keeps working | same source keeps working | package is made public separately; same source keeps working | registry needs the package on npmjs.com; same name moves over without a reinstall |

The npm behaviour was run against local registries, not against npmjs.com or GitHub Packages.

## How Paseo behaves

### Git

- **Plain update follows the default branch.** Without a ref, Paseo asks the remote for `HEAD`
  ([`managed-source.ts` L613-L655][resolve]). Installed at `--ref v1.0.0` with v1.1.0 tagged and `main` one commit
  further, a plain update skipped the release and installed the unreleased commit (G1). The install-time ref is not
  stored ([L42-L49][record]) and [the docs say so][docs-cli].
- **`--ref` on update takes a branch, tag or commit, in either direction,** and applies without asking (G2, G3). With an
  explicit ref the "installed is newer" check is skipped ([L701-L718][gitoutcome]). If a branch and a tag share a name,
  the branch wins ([L618-L619][resolve]).
- **A moving `release` branch gives one fixed command.** It moved to the newest tag, and reported `current` when run
  again (G3).
- **The app makes the plain request.** Its plugin list asks for updates without a ref
  ([`queries.ts` L200][app]) and offers "Update all" ([`installed-tab.tsx`][app-all]). Read from source; the app was not
  opened.
- **`plugin ls` shows a commit, not a version** ([L150-L156][revision]).
- **The daemon uses the host's Git credentials,** with prompts switched off ([L40][gitenv]). An isolated daemon given
  this workstation's Git and `gh` configuration cloned the private repo; the same request without a login failed (P1).
  The live daemon runs with `HOME=/root`, so it reads that configuration.
- **Git installs the whole tree and runs no `npm install`.** Runtime npm dependencies need a committed lockfile and a
  `build` entry in the manifest ([docs][docs-git]).

### npm

- **Plain update follows the `latest` tag and never goes down** ([`managed-source.ts` L690-L699][npmoutcome]). It took
  1.1.0 and ignored a 1.2.0 beta under another tag (N2).
- **`--version` goes back to an older release** (N2). It does not pin: the next plain update returns to `latest` (N2).
  Moving `latest` back does not pull an installed copy back (N3).
- **Registry and login come from the host's npm configuration;** Paseo runs `npm install` and `npm view`
  ([`npm.ts` L43-L72, L129-L154][npm]). A private registry without a token refused the install (N1).
- **Paseo does not record which registry a package came from** ([L48][record]). After the scope was pointed at another
  registry, a plain update carried on there under the same name (N4).

### Both

- **A release that fails to start changes nothing.** The update reported an error and the previous version kept running
  (G4).
- **The previous version is deleted after a successful update** ([`index.ts` L1494-L1499][update]), so going back
  downloads it again and needs the network and the login.
- **Going back does not undo data.** Update and rollback swap the code only; `plugin-settings/<id>` and
  `plugin-data/<id>` stay as the newer version left them (N4).
- **A release that needs a newer Paseo than the host runs is refused** before anything is replaced
  ([`index.ts` L1418-L1432][update]). Read from source. Paseo is therefore updated first, the plugin second.
- **An installed plugin cannot change its kind of source.** Git to npm, or either to the Paseo registry, means
  `plugin remove` and a fresh install (S1). **Remove deletes the plugin's settings and keeps its data** (S1;
  [`index.ts` L876-L899][remove]).

### An option not in the ticket: our own plugin registry

Paseo can read a private registry: static JSON records, each pinning one commit or npm version
([docs][docs-sources]). Plain updates then follow the pinned release, even for a Git source (R1). It cannot go back: an
older pin reports `installed-newer`, and `--ref` is refused (R1). It also needs hosting. Too much for one workstation.

## Publishing while the repo is private

- **What public npm would reveal.** Paseo compiles plugin TypeScript on the host, so
  [there is no publication build][docs-build] and the package holds the source itself. A published version number can
  never be reused, and [unpublishing is limited after 72 hours][npm-unpublish].
- **Trusted publishing works from a private repo; provenance does not.** npm:
  ["For packages in private repositories, provenance will not be generated even though you're using trusted publishing"][npm-tp].
  It starts by itself once the repo is public. It needs GitHub-hosted runners, npm 11.5.1 and Node 22.14.
- **Set trusted publishing up on the day of the first release.** It is configured in the settings of a package, and a
  new configuration [expires unless a publish succeeds within 2 days][npm-tp].
- **Do not plan on an npm token in CI.** npm removes direct publishing with such tokens
  [in January 2027][npm-tokens]; what remains is trusted publishing, or staging a version that a person approves with
  two-factor authentication.
- **A private npm package needs a paid account:** [$7 a month][npm-price] for a personal one.
- **GitHub Packages accepts only a classic personal access token** outside Actions, [even for public packages][ghp-perms],
  and [fine-grained tokens do not work][ghp-fine]. The workstation's `gh` login lacks the `read:packages` scope. Free
  storage is [500 MB, shared with Actions artifacts][ghp-bill]; without a payment method, use beyond that is blocked. The
  package's scope must be the account name, `@slamdev`.
- **A GitHub environment is no approval gate here.** On the Free plan required reviewers exist
  [only for public repositories][gh-env]. The `environment: npm` line in
  [paseo-bots' release workflow](https://github.com/oliexe/paseo-bots/blob/main/.github/workflows/release.yml) would add
  nothing while this repo is private.

## Going public

- **The Git copy survives.** The address stays the same, and a login is no longer needed. It also survives a history
  replaced under the same address: a plain update moved to the new history (G5). Tags dropped that way are no longer
  reachable for a rollback (G5).
- **An npm copy survives,** as long as the package keeps its name. A copy from GitHub Packages moves to npmjs.com by
  changing the scope's registry in `~/.npmrc` and publishing a higher version there (N4).
- **Switching the workstation to the Paseo registry costs one reinstall,** which deletes the plugin's settings. That is
  the same from every channel.
- **The Paseo registry takes a public GitHub repo or a public npm package.** [npm releases get automatic update PRs; Git
  updates are submitted by hand][docs-registry]. Each new version is reviewed. Provenance is optional, but the package must name a
  GitHub repository, and [runtime npm dependencies must be locked][docs-publish].
- **Old Actions logs and history [become visible][gh-public]** when the repo does.

## Not proven

- **Nothing was published**, so npm trusted publishing from a private repo, npm private packages and GitHub Packages rest
  on their docs. In particular, Paseo requires an `integrity` value from the registry ([`npm.ts` L141-L144][npm]); that
  GitHub Packages returns one was not checked. Paseo's docs describe that setup as working.
- **A full install from this repo.** It has no plugin yet. The clone from GitHub worked and then stopped at the missing
  manifest (P1); install and update ran against local repositories.
- **An actual switch from private to public**, including the claim that the installed copy keeps updating. It follows
  from the unchanged address.
- **Restoring settings across a reinstall** by copying `plugin-settings/<id>` aside and back.
- **The npm scope.** npm's public API answers "Scope not found" for `slamdev`, the same as for a made-up name. That
  suggests nobody has it; whether it can be registered was not tried.
- **How long the `gh` login lasts.** It refreshes itself, but shows an expiry in June 2027. If it lapses, updates and
  rollbacks fail; the installed plugin keeps running.

[resolve]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/managed-source.ts#L613-L655
[record]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/managed-source.ts#L42-L49
[gitoutcome]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/managed-source.ts#L701-L718
[npmoutcome]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/managed-source.ts#L690-L699
[revision]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/managed-source.ts#L150-L156
[gitenv]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/managed-source.ts#L40
[npm]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/managed-source/npm.ts#L43-L154
[update]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/index.ts#L1418-L1506
[remove]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/index.ts#L876-L899
[app]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/app/src/plugins/gallery/queries.ts#L200
[app-all]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/app/src/plugins/gallery/installed-tab.tsx#L317-L334
[docs-cli]: https://paseo.sh/docs/reference/plugins#cli-reference
[docs-sources]: https://paseo.sh/docs/reference/plugins#plugin-sources
[docs-git]: https://paseo.sh/docs/plugins/publishing#share-through-github-or-git
[docs-build]: https://paseo.sh/docs/plugins/publishing#plugins-with-a-build-step
[docs-publish]: https://paseo.sh/docs/plugins/publishing#publish-on-npm
[docs-registry]: https://paseo.sh/docs/plugins/publishing#plugin-registry
[npm-tp]: https://docs.npmjs.com/trusted-publishers
[npm-tokens]: https://docs.npmjs.com/about-access-tokens
[npm-price]: https://docs.npmjs.com/upgrading-to-a-paid-user-account-plan/
[npm-unpublish]: https://docs.npmjs.com/policies/unpublish
[ghp-perms]: https://docs.github.com/en/packages/learn-github-packages/about-permissions-for-github-packages
[ghp-fine]: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#fine-grained-personal-access-tokens-limitations
[ghp-bill]: https://docs.github.com/en/billing/concepts/product-billing/github-packages
[gh-env]: https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
[gh-public]: https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility
