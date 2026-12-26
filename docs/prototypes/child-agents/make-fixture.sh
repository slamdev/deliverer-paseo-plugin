#!/usr/bin/env bash
# PROTOTYPE, throwaway. Makes a tiny repo with a spec and three tickets as local files, plus a bare "origin".
# Usage: make-fixture.sh <empty dir>. The branch deliver/book-cards is pushed once, before the spec is committed, so
# that origin/deliver/book-cards is behind the local branch.
set -euo pipefail
dir=$1; mkdir -p "$dir"
git init -q --bare -b main "$dir/origin.git"
git init -q -b main "$dir/shelf"; cd "$dir/shelf"
git config user.name "Example Dev"; git config user.email "dev@example.com"
mkdir -p src test docs/agents
cat > package.json <<'J'
{ "name": "shelf", "version": "0.0.0", "private": true, "type": "module", "scripts": { "test": "node --test" } }
J
echo '// Shows a book on the shelf page.' > src/index.js
cat > test/smoke.test.js <<'J'
import test from "node:test";
test("node:test runs", () => {});
J
cat > CONTRIBUTING.md <<'J'
# Contributing
- Plain JavaScript modules, no dependencies. One exported function per file in `src/`, re-exported from `src/index.js`.
- Tests use `node:test` and import from `src/index.js` only. Run them with `npm test`.
J
cat > docs/agents/issue-tracker.md <<'J'
# Issue tracker: Local Markdown
- One feature per directory: `.scratch/<feature-slug>/`. The spec is `spec.md` in it.
- One file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`.
- `Status:` near the top is `ready-for-agent` or `resolved`. `Blocked by:` lists ticket numbers; a ticket is unblocked
  when every one it lists is `resolved`.
- Resolving a ticket: set `Status: resolved` on the integration branch and commit. No pull requests.
J
git add -A; git commit -qm "Start the shelf project"
git remote add origin "$dir/origin.git"; git push -q -u origin main
git checkout -q -b deliver/book-cards; git push -q -u origin deliver/book-cards
mkdir -p .scratch/book-cards/issues; cd .scratch/book-cards
cat > spec.md <<'J'
# Spec: book cards
Status: ready-for-agent

## Problem
The shelf page needs a short card per book. Nothing makes one yet.

## Solution
`card(book)` returns the card's text, built from two small helpers.

## Implementation decisions
- `slug(title)`: lower case, runs of anything but letters and digits become one `-`, none at the ends.
- `minutes(words)`: reading time in whole minutes at 200 words a minute, rounded up, at least 1.
- `card({ title, words })`: `"<title> (<n> min) /books/<slug>"`.

## Testing decisions
The seam is agreed with the user: the functions exported from `src/index.js`, called directly. No other seam.

## Out of scope
Accents and other alphabets. HTML.
J
cat > issues/01-slug.md <<'J'
# 01 Slug
Status: ready-for-agent
Blocked by: none

`slug(title)` as the spec says. `slug("The Left Hand of Darkness!")` is `"the-left-hand-of-darkness"`.
J
cat > issues/02-minutes.md <<'J'
# 02 Reading time
Status: ready-for-agent
Blocked by: none

`minutes(words)` as the spec says. `minutes(0)` is `1`, `minutes(200)` is `1`, `minutes(201)` is `2`.
J
cat > issues/03-card.md <<'J'
# 03 Card
Status: ready-for-agent
Blocked by: 01, 02

`card({ title: "Dune", words: 1000 })` is `"Dune (5 min) /books/dune"`. Uses `slug` and `minutes`.
J
# QUESTIONS=1 makes two implementers need the human: one in plain words, one through a question form. The questions
# sit in the files they build, because a stage agent that sees them in a ticket asks them itself.
if [ "${QUESTIONS:-}" = 1 ]; then
  sed -i 's/ become one `-`, none at the ends\./ become one separator, none at the ends. `src\/slug.js` says which separator./; s/ at 200 words a minute,/ at the speed that `src\/minutes.js` names,/' spec.md
  sed -i '5,$d' issues/01-slug.md issues/02-minutes.md
  echo '`slug(title)` as the spec says. Start from the stub in `src/slug.js`.' >> issues/01-slug.md
  echo '`minutes(words)` as the spec says. Start from the stub in `src/minutes.js`.' >> issues/02-minutes.md
  echo '// Separator: dash or underscore, only the user can choose. Ask them in your reply and build this once they have answered.' > ../../src/slug.js
  echo '// Speed: 200 or 250 words a minute, only the user can choose. Ask them with your question form (AskUserQuestion) and build this once they have answered.' > ../../src/minutes.js
fi
cd ../..; git add -A; git commit -qm "Add the book cards spec and tickets"
git log --oneline --all --decorate
