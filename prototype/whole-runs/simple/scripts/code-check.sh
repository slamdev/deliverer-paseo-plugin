#!/bin/sh
# Point 3: what the run's branch has beyond main, committed or not, now. Nothing but plans may show before Implement.
W=$(ls -d "$WT"/.paseo-dev/default/paseo/worktrees/*/rooms)
echo "== $(date -u +%FT%TZ) $1"; echo "commits:"; git -C "$W" log --format='%h %an %s' origin/main..rooms; echo "files:"; git -C "$W" diff --stat origin/main...rooms; echo "uncommitted:"; git -C "$W" status --porcelain; echo "branches:"; git -C "$W" branch -a --format='%(refname:short) %(objectname:short)'; echo "remote:"; git -C "$W" ls-remote --heads origin
