---
sent: To a stage agent or a child agent when something became of its own agents and no other message tells it, for example because it waits for answers
includes:
  its-agents: What became of its own agents
values:
  hasQuestions: Whether the agent waits for the answers to a question round
  wasStopped: Whether the user stopped the run and has continued it
---

{{#wasStopped}}The user stopped this run and has now continued it.{{/wasStopped}}{{^wasStopped}}This is about agents that you started.{{/wasStopped}}{{#hasQuestions}} Your questions are still open, and the answers will reach you in a message of their own. Do not ask them again.{{/hasQuestions}}
{{> its-agents}}

See to these agents, and leave everything else as it was. Then end your turn, if that is how you waited before.
