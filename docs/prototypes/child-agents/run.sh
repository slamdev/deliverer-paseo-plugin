#!/usr/bin/env bash
# PROTOTYPE, throwaway. Starts implement-spec as a stage agent on a fresh fixture, in the throwaway Paseo that
# `node dev/paseo.ts up --with claude` started.
# Usage: run.sh <new dir> <suffix file> <model> <skills dir> [extra `paseo run` options]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); dir=$1 suffix=$2 model=$3 skills=$4; shift 4
cli() { node "$here/../../../dev/paseo.ts" --instance "${INSTANCE:-default}" cli "$@"; }
"$here/make-fixture.sh" "$dir" > /dev/null
git -C "$dir/shelf" checkout -q main
cli workspace create --isolation worktree --path "$dir/shelf" --mode checkout-branch --branch deliver/book-cards \
  --title "Book cards" --json | tee "$dir/workspace.json"
ws=$(node -e 'const w=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(w.workspaceId??w.id)' "$dir/workspace.json")
{ sed '1,/^---$/{/^---$/!d}' "$skills/implement-spec/SKILL.md" | sed '1,/^---$/d'; sed "s#SKILLS_DIR#$skills#g" "$suffix"; } > "$dir/prompt.md"
cli run --no-wait --provider "claude/$model" --mode auto --workspace "$ws" --title Implement --json "$@" "$(cat "$dir/prompt.md")" | tee "$dir/agent.json"
