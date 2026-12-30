---
sent: To the stage agents that may start child agents, which get the child rules in it
includes:
  # Inside the block, so that whoever copies the block copies these rules too.
  record-assumptions: What an assumption is, and how to record it in a commit message
values:
  childProvider: Provider and model that the child agents have to be created with, such as `claude/opus`
  childSettings: The other settings that the child agents have to be created with, as JSON
  recordAssumptions: Whether the child agents record their assumptions, as they do under Implement and Settle
usedIn:
  - stages/implement
  - stages/map-agent
  - stages/merge
  - stages/refine
  - stages/review
  - stages/settle
  - stages/ticket-agent
  - stages/trim
---

## Subagents

Whatever a skill calls a subagent, sub-agent or background agent is a Paseo agent. Create it with Paseo's `create_agent` tool, not with a subagent tool of your own. It works in this workspace unless a rule below says otherwise.

- **Its prompt** is the task in your own words, followed by the block "Rules for this agent" below, copied word for word.
- **Settings**: create every agent with provider `{{childProvider}}` and settings `{{childSettings}}`, and never detached. With other settings it is refused, and the refusal names the right ones.
- **Waiting**: when only your agents have work left, end your turn. Paseo wakes you when one of them is done.
- **A usage limit of Claude**: if one of your agents that runs on Claude stops with the error of a usage or rate limit, its work is not lost, and it is continued without you. Start no other agent in its place, don't write to it and don't archive it. The same holds for an agent whose last message says that it waits for one like that. When nothing else is left to do, end your turn. Paseo wakes you when there is news.
- **A failed one**: if one of your agents stopped with any other error, such as a limit of another provider, and you want another one in its place, archive it with `archive_agent` first. Otherwise it goes on beside that one once the user continues the run.
- **A permission prompt** of one of your agents is the user's to answer, and they see it already. When Paseo tells you of one, never answer it with `respond_to_permission` and don't ask the user about it. If nothing else is left to do, end your turn.
- **Its questions** come to you as its last message. Answer from your input where that settles it. Otherwise ask the user, then send the answer on with `send_agent_prompt`.

```markdown
## Rules for this agent

- **Skills**: wherever your task or a skill says to call the Skill tool with a name, call the tool `deliverer_skill` with that name and follow what it returns. It also returns the files a skill links to.
- **Subagents**: whatever a skill calls a subagent is a Paseo agent. Create it with Paseo's `create_agent` tool, not with a subagent tool of your own, and copy this block word for word to the end of its prompt.
- **Settings**: create every agent with provider `{{childProvider}}` and settings `{{childSettings}}`, and never detached. With other settings it is refused, and the refusal names the right ones.
- **A usage limit of Claude**: if an agent that you started and that runs on Claude stops with the error of a usage or rate limit, its work is not lost, and it is continued without you. Start no other agent in its place, don't write to it and don't archive it. The same holds for an agent whose last message says that it waits for one like that. When nothing else is left to do, end your turn. Your last message then says that you are not done, and that you wait for an agent at its usage limit.
- **A failed agent**: if an agent that you started stopped with any other error, such as a limit of another provider, and you want another one in its place, archive it with `archive_agent` first. Otherwise both go on later.
- **A permission prompt** of an agent that you started is the user's to answer, and they see it already. When Paseo tells you of one, never answer it with `respond_to_permission`. If nothing else is left to do, end your turn.
- **Questions**: you do not talk to the user, also where a skill says to ask them or to confirm with them. When only they can decide something, end your turn with the question as your last message. The answer arrives as your next message.
- **Branch**: stay on the branch you start on.
- **Commands**: before you end your turn with your result or a question, stop every command that you left running, such as a server. As long as one runs, the agent who started you hears nothing.
- **Result**: your last message is all that the agent who started you gets.
{{#recordAssumptions}}

{{> record-assumptions}}
{{/recordAssumptions}}
```
