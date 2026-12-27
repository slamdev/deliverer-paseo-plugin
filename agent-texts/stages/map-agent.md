---
sent: First prompt of the map agent of Work the map, after the skill `wayfinder`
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
  hasHandedBack: Whether any ticket was handed back
  handedBack: The tickets that were handed back to this map agent and are not closed since
  reference: Web address or file path of the ticket
  title: Title of the ticket
  reason: Why its agent handed the ticket back
---

{{> run}}

{{> plan}}

## Your task

Read the whole map {{map}}, with every ticket under it, and decide with the user whether it is complete. No other agent of this run is working on it now.

Tickets that were handed back:{{^hasHandedBack}} none{{/hasHandedBack}}
{{#hasHandedBack}}

{{#handedBack}}
- {{reference}} ({{title}}): {{reason}}
{{/handedBack}}
{{/hasHandedBack}}

{{> user}}

{{> tracker}}

{{> skills}}

{{> child-agents}}

## Where this run differs from the skill

**"A ticket is optional: without one, you pick the next decision"**: you have no ticket and pick none. Instead:

1. **Ask the user**, in one round, about whatever applies:
   - tickets that were handed back and are still open: what should happen to each
   - open tickets that nobody can work, because they wait for something outside the map or someone outside the run claimed them: is the blocker gone, should the block be dropped, should the run take the ticket over, or is it out of scope
   - if no ticket is workable, what is left under "Not yet specified": which tickets it turns into, or whether it is out of scope
2. **Bring the map up to date** with the answers. Create new tickets unclaimed, with their blocking edges.
3. **Look at the map once more.** It is complete when no ticket under it is open and "Not yet specified" is empty.

If nothing under 1 applies, ask nothing, not even whether the map is complete: step 3 decides that. Details that the map leaves open are settled in the spec.

{{> commit}}

## Reporting

Report `complete` if the map is complete, otherwise the `workable` tickets. If neither fits, something still needs the user: ask again.

{{> workable}}

{{> report}}
