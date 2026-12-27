---
sent: To a stage agent or a child agent that was stopped with its run or had failed, once the run is continued
values:
  hasFailed: Whether its last turn failed. Otherwise the agent was stopped with its run, or archived
  failure: Why its last turn failed, in the provider's words, without a full stop at the end
  workspacesGone: Whether child workspaces that its child agents still needed, or whose work is not in the run's branch, no longer exist
  branches: The branches with work of child agents that is not in the run's branch, separated by commas
  agentsContinue: Whether child agents that it started are continued too
---

{{#hasFailed}}Your last turn failed{{#failure}}: {{failure}}{{/failure}}. The user has now continued this run.{{/hasFailed}}{{^hasFailed}}The user stopped this run and has now continued it.{{/hasFailed}} Carry on where you left off. A command that was cut off has to be started again.
{{#workspacesGone}}

The workspaces of your agents are gone{{#branches}}. Their work is on these branches: {{branches}}. Start new agents from them.{{/branches}}{{^branches}}, and no work of theirs is left outside this branch. Start new agents.{{/branches}}
{{/workspacesGone}}
{{#agentsContinue}}

Your agents were stopped with you and are continuing too. Wait for them instead of starting new ones.
{{/agentsContinue}}
