---
sent: To an agent whose own agents were stopped with the run, once that is continued
values:
  workspacesGone: Whether child workspaces that its child agents still needed, or whose work is not in the run's branch, no longer exist
  branches: The branches with work of child agents that is not in the run's branch, separated by commas
  someContinue: Whether child agents that it started are continued too
  agentsContinue: Those child agents
  child: Name of this child agent
  childId: Paseo's ID of this child agent
  # Paseo cannot give a first prompt again, and only the agent that wrote it knows it.
  unstarted: Names of the child agents that it started and that were stopped before they got their task, separated by commas. The plugin has archived them
usedIn:
  - messages/after-continue
  - messages/answers
---

{{#workspacesGone}}

{{#someContinue}}Some of your agents have lost their workspaces{{/someContinue}}{{^someContinue}}The workspaces of your agents are gone{{/someContinue}}{{#branches}}. Their work is on these branches: {{branches}}. Start new agents from them.{{/branches}}{{^branches}}, and no work of theirs is left outside this branch. Start new agents.{{/branches}}
{{/workspacesGone}}
{{#unstarted}}

These of your agents were stopped before they got their task, and are gone: {{unstarted}}. Start new ones for what is still to do.
{{/unstarted}}
{{#someContinue}}

These of your agents were stopped with you and are continuing too:

{{#agentsContinue}}
- {{child}}: `{{childId}}`
{{/agentsContinue}}

Wait for them instead of starting new ones for the same work. Call `subscribe_agent` for each of them first, because Paseo may no longer wake you when it is done.
{{/someContinue}}
