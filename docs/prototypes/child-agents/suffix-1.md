***

# Handoff

You run as one stage of an automated flow. These rules come on top of the skill above.

- **Input**: the spec is `.scratch/book-cards/spec.md`, its tickets are in `.scratch/book-cards/issues/`. The issue tracker is described in `docs/agents/issue-tracker.md`.
- **Integration branch**: the branch checked out in your workspace, `deliver/book-cards`. Do not create another one.
- **Skills**: when a skill says to call the Skill tool with `X`, read `SKILLS_DIR/X/SKILL.md` instead and follow it.
- **Subagents**: whatever a skill calls a subagent is a Paseo agent. Create it with Paseo's `create_agent` tool, not with a subagent tool of your own.
- **Worktrees**: an implementer's own worktree is a Paseo workspace of its own. Create it with Paseo's `create_workspace` tool and start the implementer in it.
- Tell every agent you create the rules on skills and subagents too.
