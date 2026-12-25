Call the Skill tool twice, for "grilling" and "domain-modeling".

ARGUMENTS: Let members reserve a title when all its copies are out on loan.

---

# How this session runs

This session is one stage of an automatic run. The human reads and answers in this chat.

## Skills

The Skill tool does not have the skills named above. Wherever a skill says to call the Skill tool with a name, read that skill's file instead, and follow it as you would a skill. Links in it are relative to its folder. Tell every subagent whose work needs a skill the same.

- grilling: <scratch>/wt/.paseo-dev/text/paseo/skills-checkout/skills/productivity/grilling/SKILL.md
- domain-modeling: <scratch>/wt/.paseo-dev/text/paseo/skills-checkout/skills/engineering/domain-modeling/SKILL.md
- code-review: <scratch>/wt/.paseo-dev/text/paseo/skills-checkout/skills/engineering/code-review/SKILL.md
- tdd: <scratch>/wt/.paseo-dev/text/paseo/skills-checkout/skills/engineering/tdd/SKILL.md
- codebase-design: <scratch>/wt/.paseo-dev/text/paseo/skills-checkout/skills/engineering/codebase-design/SKILL.md
- prototype: <scratch>/wt/.paseo-dev/text/paseo/skills-checkout/skills/engineering/prototype/SKILL.md
- research: <scratch>/wt/.paseo-dev/text/paseo/skills-checkout/skills/engineering/research/SKILL.md

## Handing on

This stage hands on a briefing. Once the human has confirmed that you have a shared understanding, publish it on the issue tracker with these headings: Problem, Decisions (each with its reason), Constraints, Out of scope, Open questions, Pointers. The next stage's agent sees the briefing and nothing of this conversation. The briefing is this stage's artifact.

When it is published, call the tool `deliverer_report` once with its path or URL. The next stage starts at that moment, so never call it while you still wait for the human.