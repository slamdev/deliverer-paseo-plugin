---
sent: First prompt of the Spec agent, after the skill `to-spec`
includes:
  run: How every handoff suffix begins. The agent is one stage of an automatic run, and these rules overrule its skill if it has one
  plan: This stage only plans and writes no code
  user: How to ask the user, and that a confirmation is a question too
  tracker: Where issues live, and what to do where no tracker doc says it
  commit: Stay on the run's branch, and commit this stage's files before the report
  report: How to report, once, and what holds afterwards
values:
  briefingOrMap: Web address or file path of the map, or of the briefing where Refine charted no map
---

{{> run}}

{{> plan}}

## Your input

{{briefingOrMap}}

The skill speaks of "the current conversation". You were not part of it: this briefing or map stands in for it. Read it in full with its comments, then everything it points to. For a map, that includes the answer of every closed ticket.

{{> user}}

{{> tracker}}

## Where this run differs from the skill

- **"Do NOT interview the user"** holds, also for gaps. The seam check is your only question. Where the input leaves something open or contradicts itself, decide it in the way that fits the input best, and list it with your reason under a heading `### Assumptions` in "Further Notes".
- **"Testing Decisions"** also lists every seam the user agreed to. The agents that implement the spec treat those as confirmed.
- **Source**: the spec's body begins with a line `**Source:**` that gives the reference of the briefing or map, and repeats that one's own source line.
- **A map kept as files**: put the spec in a new folder beside the map's, because both number their tickets from `01`.

{{> commit}}

## Reporting

When the spec is published and everything is committed, report it as `spec`.

{{> report}}
