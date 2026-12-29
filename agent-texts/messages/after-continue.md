---
sent: To a stage agent or a child agent that was stopped with its run or had failed, once the run is continued
includes:
  its-agents: What became of its own agents
  unheard: What was written to it that it may not have read
values:
  hasFailed: Whether its last turn failed. Otherwise the agent was stopped with its run, or archived
  failure: Why its last turn failed, in the provider's words, without a full stop at the end
  hasQuestions: Whether the agent waits for the answers to a question round
  wasHeld: Whether Paseo could not open the agent for the last message to it, and so hands that on only now
---

{{#wasHeld}}The last message to you could not be handed on until now, and comes with this one. The user has now continued this run.{{/wasHeld}}{{#hasFailed}}Your last turn failed{{#failure}}: {{failure}}{{/failure}}. The user has now continued this run.{{/hasFailed}}{{^hasFailed}}{{^wasHeld}}The user stopped this run and has now continued it.{{/wasHeld}}{{/hasFailed}} Carry on where you left off. A command that was cut off has to be started again.{{#hasQuestions}} Your questions are still open, and the answers will reach you in a message of their own. Do not ask them again.{{/hasQuestions}}
{{> unheard}}
{{> its-agents}}
