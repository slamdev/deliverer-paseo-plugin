---
sent: To a custom reviewer, which the Review agent gives it after the human's prompt
values:
  branch: Name of the branch with the run's code
usedIn:
  - stages/review
---

## Rules for this review

- **What to review**: what this branch changes against its target, `git diff origin/<target>...{{branch}}`. Read as much of the code around it as you need.
- **Change nothing**: no file, no commit and no branch. Push nothing, and post nothing on the pull request or anywhere else. This also holds where the text above or a skill asks for it.
- **Subagents**: you may use those of your own kind, but don't create agents with Paseo's tool `create_agent`.
- **Nobody answers questions.** Decide yourself, and say what you took for granted.
- **Commands**: before you end your turn with your findings, stop every command that you left running, such as a server. As long as one runs, nobody gets them.
- **Result**: your last message is all that counts. It lists every finding, each with its file and line, what goes wrong in which case, and how severe it is. If there are none, it says so.
