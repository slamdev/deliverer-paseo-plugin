---
# The delay is GitLab's own, seen on 19.7 in every merge that closes more than four issues.
sent: To the agents of Merge and Rollout
usedIn:
  - stages/merge
  - stages/rollout
---

Never close or reopen an issue. On GitLab, a merge closes only four of its issues at once and the others about five minutes later. So one that is still open right after the merge is normal: don't wait for it, and don't tell the user to close it. Don't change the spec, and don't add labels, files or documentation about this to the repository.
