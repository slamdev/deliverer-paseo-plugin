---
sent: To the agents of Settle, Review, PR and Merge, where the run has a PR
usedIn:
  - stages/merge
  - stages/pr
  - stages/review
  - stages/settle
values:
  branch: Name of the branch with the run's code
---

**If the PR comes from another branch than `{{branch}}`**, its code is not in this workspace, and this run works and reports only on `{{branch}}`. Tell the user which branch the PR comes from, and ask how to go on before you do anything else.
