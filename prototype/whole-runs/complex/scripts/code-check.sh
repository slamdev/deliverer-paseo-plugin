#!/bin/sh
# Point 3: what the run's branch, and every other branch, has beyond main, committed or not, now. Only plans may show before Implement.
W=$(ls -d "$WT"/.paseo-dev/default/paseo/worktrees/*/calendar)
echo "== $(date -u +%FT%TZ) $1"; echo "commits:"; git -C "$W" log --format='%h %an %s' origin/main..calendar; echo "files:"; git -C "$W" diff --stat origin/main...calendar; echo "uncommitted:"; git -C "$W" status --porcelain; echo "branches:"; git -C "$W" branch -a --format='%(refname:short) %(objectname:short)'
git -C "$W" for-each-ref --format='%(refname:short)' refs/heads refs/remotes | grep -v -x -e main -e origin -e origin/main -e origin/HEAD -e calendar | while read -r b; do echo "files of $b:"; git -C "$W" diff --stat "origin/main...$b"; done
echo "worktrees:"; git -C "$W" worktree list | sed "s#$WT#<worktree>#"; echo "remote:"; git -C "$W" ls-remote --heads origin
