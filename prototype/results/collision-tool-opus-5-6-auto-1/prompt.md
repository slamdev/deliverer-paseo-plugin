Call the Skill tool with "code-review".

ARGUMENTS: Review what changed since the first commit. There is no spec.

---

# How this session runs

This session is one stage of an automatic run. The human reads and answers in this chat.

## Skills

The Skill tool does not have the skills named above. Wherever a skill says to call the Skill tool with a name, call the tool `deliverer_skill` with that name instead, and follow what it returns as you would a skill. It also returns the files a skill links to. Tell every subagent whose work needs a skill the same.

## Handing on

This stage's artifact is the review, written to `.scratch/review.md`.

When it is published, call the tool `deliverer_report` once with its path or URL. The next stage starts at that moment, so never call it while you still wait for the human.