# CLAUDE.md

@../GLOSSARY.md

Name every domain concept by its glossary term, in code and prose alike. A word on an `_Avoid_` line is a mistake there.

## Built blind

Whoever reviews or merges a change has not watched it run, so the change carries its own evidence:

- **Machine-checkable**: a change is done when a test, a type or a lint rule proves it. `npm run check` runs them all and
  passes before every push.
- **Visible change**: anything a person would see differently in Paseo has its screenshots in the pull request
  description.
- **Draft until green**: a pull request stays a draft until its checks are green on the latest commit and its evidence is
  attached.

## Boundaries

- **Throwaway Paseo only**: try changes in this worktree's private Paseo, through `node dev/paseo.ts`. The bare `paseo`
  command and the Paseo tools reach the live one, where the human's agents work and only releases run.
- **The human merges and installs**: every merge to `main` is a release, with the pull request's title as its release
  note, so write that as a plain description without a prefix. The human also decides when the live Paseo gets it.
- **As if public**: write issues, pull requests and commits as if this repo were public, free of tokens, machine names,
  private addresses and home paths.
- **Boring tooling**: where a ticket or an ADR leaves the choice open, take the widely used, well-maintained option.
- **Exactly the ticket**: every extra abstraction, option or file is scope no human reviewed.

## Read when the trigger fires

Read the page of every trigger that fires before the first command or edit it covers. These pages are also the setup that
skills ask for: `/setup-matt-pocock-skills` has run.

- **Code or a test**, changed → `docs/tech/testing.md`.
- **Trying a change, getting a pull request ready, or a red check in CI** → `docs/tech/verifying-changes.md`.
- **An agent text** in `agent-texts/`, added or changed → `docs/tech/agent-texts.md`.
- **What a run stores, its stages, or the name of an agent tool**, changed → "Stored data" in `docs/tech/releasing.md`.
- **Releasing, installing, undoing, or a red `main`** → `docs/tech/releasing.md`.
- **An issue, spec or ticket**, read or written, triage labels included → `docs/tech/issue-tracker.md`.
- **A Dependabot pull request, or a Paseo version the plugin fails with** → `docs/tech/paseo-updates.md`.
- **The tried skills**, their weekly pull request, or a missing `skills.generated.json` → `docs/tech/tried-skills.md`.
- **An area of the codebase**, explored, changed or explained → every ADR in `docs/adrs/` whose filename touches it.
  Output that contradicts one says so, with the grounds for reopening it.

## Writing docs

- **A change that outdates a page in `docs/tech/`** updates it in the same pull request.
- **Cite downward only.** `GLOSSARY.md` sits at the bottom, `docs/adrs/` above it, then `docs/tech/`, with tracker
  issues on top. A page, spec or ticket links the ADR that settled a decision instead of retelling it.
- **An ADR is rare**: hard to reverse, surprising without context, **and** the result of a real trade-off. It goes in
  `docs/adrs/`, also where a skill says `docs/adr/`.
- **`docs/tech/` holds the rest**: the unwritten convention, the sequence a release follows, the gotcha no config file
  confesses, one page per topic. What one command or one file answers stays out, because the copy goes stale.

## Comments

A comment says what the code cannot: why it is this way, a constraint the reader can't see, the evidence behind a
number, a deliberate deviation. A test case gets one line naming its scenario. Everything the code already says (a
header naming what the file declares, prose retelling an expression, a label set or a test's inputs) stays out.

- **The code as it is**: history ("was X until Y") goes in the commit message, unless the reader needs it to leave the
  code alone ("reverting this broke X on <date>").
- **Only an ADR or a glossary term is cited**, once, without restating it. Where a comment would point at an issue, a
  ticket, a finding code (`C2`, `F6`) or a `docs/tech/` section, it states the reason itself.
- **A comment a tool, a doc or an agent's instructions require stays** (the version beside an action's pinned commit, a
  lint directive); these rules govern its wording, not its existence.
- **These rules outrank the surrounding comment style**: fix a comment that breaks them where your edit touches its
  lines, and leave the rest of the file alone.
