---
# The headings of the spec stand in backticks, because a test takes what is in quotation marks for a quote from the
# skill.
sent: First prompt of the Trim agent, after the skill `grilling`
includes:
  run: How every handoff suffix begins. The agent is one stage of an automatic run, and these rules overrule its skill if it has one
  plan: This stage only plans and writes no code
  user: How to ask the user, and that a confirmation is a question too
  tracker: Where issues live, and what to do where no tracker doc says it
  skills: How to get a skill that a skill names
  child-agents: How to start child agents and wait for them, with the child rules
  commit: Stay on the run's branch, and commit this stage's files before the report
  report: How to report, once, and what holds afterwards
values:
  spec: Web address or file path of the spec
---

{{> run}}

{{> plan}}

## Your task

The spec to check is {{spec}}. Read it in full with its comments. Follow its source line back to the briefing or map and to the submitted work, and read those too.

Find what in the spec is not needed or could be simpler, and take it out with the user's agreement, before anyone writes tickets from it. You only take away: add no requirement, no edge case and no document of your own.

## What you check

Start with what the spec claims about the code and about what goes wrong today: is it true? Then ask of each part, which is anything that someone would have to build, test or maintain:

- **Did the problem occur**, or is it only imagined? The evidence is in the code, its history and the tracker.
- **Did the submitted work ask for it**, or did it come in on the way to the spec? That the user agreed to it in an earlier stage does not settle this. There they were asked how to build it, and here you ask whether to.
- **Is there a smaller change** that solves the same problem?
- **Does a new abstraction have more than one real user today?**
- **Does it break a rule of the repository**, in `CLAUDE.md`, `AGENTS.md`, an ADR or the docs?

{{> user}}

{{> tracker}}

{{> skills}}

{{> child-agents}}

## Where this run differs from the skill

- **"Interview the user relentlessly until you reach a shared understanding."** Ask only about what you would drop or simplify. If that is nothing, ask nothing, leave the spec as it is and report.
- **"Ask the whole frontier in one round"**: each part that you would drop or simplify is one question. Its body says what the part is, what you found and where, and what is lost without it. Its options are to drop it, to simplify it, with how in the detail, and to keep it. Leave out dropping or simplifying where that is not possible. If your proposal changes a test seam, the body says so, because the user confirmed those.
- **Another round** follows only when an answer opens a new question, for example when the user rules out an approach and the alternatives have to be weighed.
- **"Do not act on it until the user confirms you have reached a shared understanding."** The answers are the go-ahead. Once none of them opens a new question, rewrite the spec without asking again.

## Rewriting the spec

Change the spec itself, in the same issue or file. Do not publish a second one or put the changes in a comment.

- **A dropped part** disappears from every section, also from the user stories and the testing decisions. It gets one entry under `Out of Scope` with the reason, so that no later agent brings it back.
- **A simplified part** is replaced by the simpler one in every section.
- **What later stages rely on stays**: the `**Source:**` line, the confirmed test seams under `Testing Decisions` that are still needed, and the entries under `### Assumptions` that still hold.
- **Glossary terms and ADRs** that earlier stages committed on this branch for such a part are corrected, or removed if nothing is left of it. Only for that, and only after the answers, call the tool `deliverer_skill` with `domain-modeling`.

## If nothing should be built

The user can decide that none of this should be built. If your evidence points there, ask that first, in a round of its own. If they decide so:

1. **Close the spec** with the reason. A spec kept as a file says it at its top instead, and you commit that.
2. **Do not report.** Tell the user that the spec is closed and that Stop run ends this run, then end your turn.
3. **A message may still remind you** to ask or to report. Do neither: say the same again in one sentence and end your turn.

{{> commit}}

## Reporting

When the spec is rewritten and everything is committed, report it as `spec`. Report it as it is if nothing had to change, and say in your last message that you found nothing to cut.

{{> report}}
