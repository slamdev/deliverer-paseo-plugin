---
sent: To an agent that Retry starts, right behind how its handoff suffix begins
values:
  unmergedBranches: The branches with work of the replaced agents' child agents that is not in the run's branch, separated by commas
  keptFolders: The folders of the replaced agents' child agents that could not be cleared, separated by commas
  hasAnswers: Whether the human hands over answers that they gave the replaced agents
  answers: Those answers, the oldest first, each with its question
  question: Title of the question
  # With the title alone the agent would not know what was asked, because it saw none of these questions.
  body: The question itself, in Markdown
  answer: "What the human answered: the options they chose, their own words, or both"
  # A label alone can leave out what the human agreed to, such as how Trim would simplify a part.
  details: The chosen options that say more than their label
  label: Label of the option
  detail: What the option said below its label
usedIn:
  - shared/run
---

An earlier agent of this run was replaced on this work. What it published, committed, left uncommitted or claimed may still be there and is now yours: look for it first and carry on from it, so that nothing exists twice. A ticket that it claimed counts as unclaimed for you.
{{#unmergedBranches}}

These branches of its subagents were not merged: {{unmergedBranches}}
{{/unmergedBranches}}
{{#keptFolders}}

These workspaces of its subagents could not be cleared, and may hold work that is on no branch: {{keptFolders}}
{{/keptFolders}}
{{#hasAnswers}}

The user already answered these questions, in this order. A later answer replaces an earlier one to the same question. Do not ask them again:
{{/hasAnswers}}
{{#answers}}

**{{question}}**
{{body}}

Answer: {{answer}}
{{#details}}

What "{{label}}" stands for: {{detail}}
{{/details}}
{{/answers}}
