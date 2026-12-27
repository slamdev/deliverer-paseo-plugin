---
sent: To a stage agent, when the human changes an answer that they had sent
values:
  # The first line must not look like that of a round's answers, or the client part shows a summary in the message's place.
  round: Which of the agent's question rounds this is, counted from 1
  question: Title of the question
  answer: "What the human answered: the options they chose, their own words, or both"
---

Answers to round {{round}} (changed)

**{{question}}**
{{answer}}

This replaces the earlier answer. Rework what followed from it, and ask again where that opens a decision.
