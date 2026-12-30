---
sent: To every stage agent, at the end
values:
  isLastStage: Whether no stage follows, as after Rollout, and after PR where that starts from a branch
usedIn:
  - stages/implement
  - stages/map-agent
  - stages/merge
  - stages/pr
  - stages/refine
  - stages/review
  - stages/rollout
  - stages/settle
  - stages/spec
  - stages/ticket-agent
  - stages/tickets
  - stages/trim
---

Call the tool `deliverer_report` once. The run moves on at that moment, so never call it while you wait for the user or for an agent.

- **References**: an issue or PR is its full web address, a file is its path from the repository root, a branch is its name. Add nothing to them.
- **A refused report** says why. Put it right and call again.
- **After an accepted report**, you can still talk with the user and change what you published. Do not report again.{{^isLastStage}} But change no code and start no agent that does, because the next stage has already started and may work in the same files. It does not know of what you change or hear now: tell the user that, and what they should pass on to it.{{/isLastStage}}
