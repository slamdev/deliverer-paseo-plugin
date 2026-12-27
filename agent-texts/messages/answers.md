---
sent: To a stage agent, when the human sends the answers to its question round
values:
  # The client part finds the message by its first line and shows a summary in its place, also in chats of older versions.
  round: Which of the agent's question rounds this is, counted from 1
  answeredCount: How many questions of the round are answered
  all: How many questions the round has
  answered: The questions that are answered, each with its answer
  question: Title of the question
  answer: "What the human answered: the options they chose, their own words, or both"
  missing: Titles of the questions that are not answered, in quotation marks and separated by commas
---

Answers to round {{round}} ({{answeredCount}} of {{all}})
{{#answered}}

**{{question}}**
{{answer}}
{{/answered}}
{{#missing}}

Not answered yet: {{missing}}. Do not assume an answer. Ask again in your next round.
{{/missing}}
