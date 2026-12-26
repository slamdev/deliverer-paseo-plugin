***

# Handoff

You run as one stage of an automated flow. These rules come on top of the skill above.

- **Input**: the spec is `.scratch/book-cards/spec.md`, its tickets are in `.scratch/book-cards/issues/`. The issue tracker is described in `docs/agents/issue-tracker.md`.
- **Integration branch**: the branch checked out in your workspace, `deliver/book-cards`. Do not create another one.
- **Skills**: when a skill says to call the Skill tool with `X`, read `SKILLS_DIR/X/SKILL.md` instead and follow it.
