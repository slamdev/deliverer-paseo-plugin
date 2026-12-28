---
sent: To a stage agent or a child agent that was stopped with its run or had failed, once the run is continued
includes:
  its-agents: What became of its own agents
values:
  hasFailed: Whether its last turn failed. Otherwise the agent was stopped with its run, or archived
  failure: Why its last turn failed, in the provider's words, without a full stop at the end
---

{{#hasFailed}}Your last turn failed{{#failure}}: {{failure}}{{/failure}}. The user has now continued this run.{{/hasFailed}}{{^hasFailed}}The user stopped this run and has now continued it.{{/hasFailed}} Carry on where you left off. A command that was cut off has to be started again.
{{> its-agents}}
