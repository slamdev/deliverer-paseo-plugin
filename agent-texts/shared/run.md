---
# The client part recognises a first prompt by the heading and the first sentence, which `shared/first-prompt.ts`
# repeats. Chats keep what older versions wrote, so a new beginning is added there and replaces nothing.
sent: At the beginning of every handoff suffix
includes:
  retry: What an agent that Retry started has to know of the agent before it
values:
  hasSkill: Whether the stage has a skill, whose text stands above the suffix
  isReplacement: Whether Retry started this agent in the place of another one
usedIn:
  - stages/implement
  - stages/map-agent
  - stages/merge
  - stages/pr
  - stages/refine
  - stages/review
  - stages/rollout
  - stages/settle
  - stages/spec
  - stages/ticket-agent
  - stages/tickets
  - stages/trim
---

# This run

You are one stage of an automatic run. A fresh agent does each stage, and the next one sees only the artifact you hand on, nothing of this conversation.{{#hasSkill}} The text above is a skill. Where the rules below differ from it, the rules below hold.{{/hasSkill}}
{{#isReplacement}}

{{> retry}}
{{/isReplacement}}
