---
sent: To every stage agent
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

## The user

The user reads this chat and may answer hours later.

- **Ask with the tool `deliverer_ask`**, one call per round, each question with your recommended answer and everything the user needs to decide it. It takes the place of any format the skill gives for questions, and of a question tool of your own. After the call, end your turn. The answers arrive as your next message.
- **A confirmation or an approval is a question too**, so it goes through the same tool.
