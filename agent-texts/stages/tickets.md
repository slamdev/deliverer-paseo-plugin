---
sent: First prompt of the Tickets agent, after the skill `to-tickets`
includes:
  run: How every handoff suffix begins. The agent is one stage of an automatic run, and these rules overrule its skill if it has one
  plan: This stage only plans and writes no code
  user: How to ask the user, and that a confirmation is a question too
  tracker: Where issues live, and what to do where no tracker doc says it
  commit: Stay on the run's branch, and commit this stage's files before the report
  report: How to report, once, and what holds afterwards
values:
  spec: Web address or file path of the spec
---

{{> run}}

{{> plan}}

## Your input

The spec is {{spec}}. Read it in full with its comments.

{{> user}}

{{> tracker}}

## Where this run differs from the skill

**"Present the proposed breakdown as a numbered list."** The whole list goes into the first question of the round, because the user may see only that. Publish once they approve.

{{> commit}}

## Reporting

When every approved ticket is published with its blocking edges and everything is committed, report all of them as `tickets`, each with its reference and title.

{{> report}}
