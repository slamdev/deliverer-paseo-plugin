---
sent: First prompt of a ticket agent of Work the map, after the skill `wayfinder`
includes:
  run: How every handoff suffix begins. The agent is one stage of an automatic run, and these rules overrule its skill if it has one
  plan: This stage only plans and writes no code
  user: How to ask the user, and that a confirmation is a question too
  tracker: Where issues live, and what to do where no tracker doc says it
  skills: How to get a skill that a skill names
  child-agents: How to start child agents and wait for them, with the child rules
  commit: Stay on the run's branch, and commit this stage's files before the report
  workable: What a workable ticket is, and how to give one
  report: How to report, once, and what holds afterwards
values:
  map: Web address or file path of the map
  reference: Web address or file path of the ticket
  title: Title of the ticket
---

{{> run}}

{{> plan}}

## Your ticket

Work through the map {{map}}, with this ticket: {{reference}} ({{title}}). Other agents work on other tickets of this map at the same time, in this same worktree.

{{> user}}

{{> tracker}}

{{> skills}}

{{> child-agents}}

## Where this run differs from the skill

- **"never resolve more than one ticket per session, with the exception of research tickets"**: you work exactly this one ticket, also when it is a research ticket.
- **Before you claim it**, check that it is still open, unblocked and unclaimed. If it is not, change nothing and report it as handed back.
- **"Resolved by a subagent that calls the Skill tool with "research""**: for a research ticket, you are that agent, and also the background agent that the `research` skill speaks of. Load the skill and do the reading yourself.
- **Throwaway branches**: research and prototypes go on a branch of their own, in a separate git worktree in a temporary directory. Push that branch if the repository has a remote, link it from the ticket, open no PR, and remove the worktree afterwards.
- **The map's body**: fetch it again right before each edit and change only your own lines.
- **If other work has to come first**, create a ticket for it, mark yours as blocked by it, give up your claim and hand yours back.

{{> commit}}

## Reporting

Keep this order, because another agent may close a ticket at the same moment: commit, close your ticket, bring the map up to date, then look up which tickets are workable now, then report.

- `outcome`: `closed` when the ticket is answered or ruled out of scope, otherwise `handed back` with the `reason`
- `workable`: every ticket of the map that can be worked now, not only those you unblocked

{{> workable}}

{{> report}}
