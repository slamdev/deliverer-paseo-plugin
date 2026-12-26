***

# Handoff

You run as one stage of an automated flow. These rules come on top of the skill above.

- **Input**: the spec is `.scratch/book-cards/spec.md`, its tickets are in `.scratch/book-cards/issues/`. The issue tracker is described in `docs/agents/issue-tracker.md`.
- **Integration branch**: the branch checked out in your workspace, `deliver/book-cards`. Do not create another one.
- **Skills**: when a skill says to call the Skill tool with `X`, read `SKILLS_DIR/X/SKILL.md` instead and follow it.
- **Subagents**: whatever a skill calls a subagent is a Paseo agent. Create it with Paseo's `create_agent` tool, not with a subagent tool of your own.
- **Worktrees**: an implementer's own worktree is a Paseo workspace of its own. Create it with Paseo's `create_workspace` tool and `background: true`, so that it stays out of the user's list, and start the implementer in it with `background: false`.
- **Questions**: only you talk to the user. An agent you create that needs something only the user can decide ends its turn with the question as its last message, and opens no question form. You ask the user, then send the answer on with `send_agent_prompt`.
- Tell every agent you create the rules on skills, subagents and questions too.
