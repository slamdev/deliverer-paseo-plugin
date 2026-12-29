---
sent: To a stage agent, when the human changes an answer that they had sent
values:
  # The first line must not look like that of a round's answers, or the client part shows a summary in the message's place.
  round: Which of the agent's question rounds this is, counted from 1
  question: Title of the question
  answer: "What the human answered: the options they chose, their own words, or both"
  hasHandedOn: Whether the agent has already reported and another stage follows, so that others may work in the same files
---

Answers to round {{round}} (changed)

**{{question}}**
{{answer}}

This replaces the earlier answer. {{^hasHandedOn}}Rework what followed from it, and ask again where that opens a decision.{{/hasHandedOn}}{{#hasHandedOn}}You have reported already, so change no code because of it and start no agent that does. Correct what you published, and tell the user what to pass on to the agent that works now.{{/hasHandedOn}}
