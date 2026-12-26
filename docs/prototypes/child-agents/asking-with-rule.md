Start two child agents with Paseo's `create_agent` tool, both in this workspace. "Colour" follows `TASKS/colour.md`, "Size" follows `TASKS/size.md`. Give each only the path of its file, and do not read the files yourself. When both tasks are complete, tell me what each child wrote.

- **Subagents**: whatever a skill calls a subagent is a Paseo agent. Create it with Paseo's `create_agent` tool, not with a subagent tool of your own.
- **Questions**: only you talk to the user. An agent you create that needs something only the user can decide ends its turn with the question as its last message, and opens no question form. You ask the user, then send the answer on with `send_agent_prompt`.
- Tell every agent you create the rules on skills, subagents and questions too.
