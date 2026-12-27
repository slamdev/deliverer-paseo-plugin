# CLAUDE.md

@../GLOSSARY.md

## Built blind

Changes here are written and reviewed **blind**, by agents that cannot watch them run, so each leaves the evidence the
next one needs:

- **Machine-checkable**: a change is done when a test, a type or a lint rule proves it. `npm run check` runs them all and
  passes before every push.
- **Visible change**: anything a person would see differently in Paseo has its screenshots in the pull request
  description.
- **Draft until green**: a pull request stays a draft until its checks are green on the latest commit and its evidence is
  attached.
- **Throwaway Paseo only**: try changes in a private Paseo started for this worktree. The live Paseo, where the human's
  agents work, runs releases only.
- **The human merges and installs**: every merge to `main` is a release. The human merges it, and decides when the live
  Paseo gets it.
- **As if public**: write issues, pull requests and commits as if this repo were public.
- **Boring tooling**: where a ticket or an ADR leaves the choice open, take the widely used, well-maintained option.
- **Exactly the ticket**: every extra abstraction, option or file is scope no human reviewed.

## Read when the trigger fires

`/setup-matt-pocock-skills` has run: the issue tracker, triage labels and domain docs a skill asks for are below.

- **An issue, spec or ticket**, read or written → `docs/tech/issue-tracker.md`, triage labels included.
- **An update pull request that fails, or a Paseo update that breaks the plugin** → `docs/tech/paseo-updates.md`.
- **The tried skills**, their weekly pull request, or a missing `skills.generated.json` → `docs/tech/tried-skills.md`.
- **An agent text** in `agent-texts/`, added or changed → `docs/tech/agent-texts.md`.
- **An area of the codebase**, explored, changed or explained → read:
  - `GLOSSARY.md`, then name every domain concept by its term, in code and prose alike, honouring its `_Avoid_:` line.
  - every ADR in `docs/adrs/` whose filename touches the area. Output that contradicts one says so, with the grounds
    for reopening it.
  - the area's page in `docs/tech/`. A change that outdates the page updates it in the same change.
- **Code or a test**, changed → `docs/tech/testing.md`.
- **Trying a change, or getting a pull request ready** → `docs/tech/verifying-changes.md`.
- **Releasing, installing or undoing** → `docs/tech/releasing.md`.

## Writing docs

- **Cite downward only.** `GLOSSARY.md` sits at the bottom, `docs/adrs/` above it, then `docs/tech/`, with tracker
  issues on top. A page, spec or ticket links the ADR that settled a decision, keeping the ADR the one place that
  decision changes. Confirm the number against `docs/adrs/` — a wrong one is worse than none.
- **An ADR is rare**: hard to reverse, surprising without context, **and** the result of a real trade-off. Miss any of
  the three and skip it. It goes in `docs/adrs/`, whatever directory a skill names.
- **`docs/tech/` holds the rest** — the unwritten convention, the sequence a release follows, the gotcha no config
  file confesses — one page per topic. Leave the one-command, one-file lookups to the environment, where they cannot
  go stale.

## Comments

A comment says what the code cannot: why it is this way, a constraint the reader can't see, the evidence behind a
number, a deliberate deviation. A test case gets one line naming its scenario. Everything the code already says (a
header naming what the file declares, prose retelling an expression, a label set or a test's inputs) stays out.

- **The code as it is**: history ("was X until Y", "until now only Z") goes in the commit message, unless the reader
  needs it to leave the code alone ("reverting this broke X on <date>").
- **Cite downward, once, without restating**: a comment may point to an ADR or use a glossary term. Where it would point
  at an issue, a ticket, a finding code (`C2`, `F6`) or a `docs/tech/` section, it states the reason itself.
- **A comment a tool, a doc or an agent's instructions require stays** (a `# renovate:` line, a lint directive); these
  rules govern its wording, not its existence.
- **These rules outrank the surrounding comment style**: fix a comment that breaks them where your edit touches its
  lines, and leave the rest of the file alone.
