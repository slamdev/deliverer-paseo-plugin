---
# `Without a map` stands in backticks, because it is a heading of this suffix, and a test takes what is in quotation
# marks for a quote from the skill.
#
# The submitted text itself has to name the issue, because Refine can also find one that asks for the same. Nobody gave
# it that one to overwrite, and in a try it asked whether the work is that issue and took the yes for enough.
#
# An edit that somebody makes to the issue during the conversation goes into the briefing. In an old briefing it would be
# lost with that, and in the original text it would stay without a decision that covers it. Refine has to look at it in
# an earlier call, because in one that reads and writes at once it sees the edit too late or not at all. It reads the
# issue once more for the write, because the user can take long to answer a question about an edit, and a later edit to
# the original text would be lost.
#
# The old source line can be the only place that holds the words typed as text, or that names another issue the work came
# from. Replacing the briefing would lose it, so it moves into the section. One that names nothing but the issue it
# stands in is left out, because the new source line says the same.
sent: First prompt of the Refine agent, after the skill `wayfinder`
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
  work: The submitted work, as the human typed it
---

{{> run}}

{{> plan}}

## The work

The user submitted this. If it names an issue, read that with its comments first.

{{work}}

{{> user}}

{{> tracker}}

{{> skills}}

{{> child-agents}}

## Where this run differs from the skill

"Chart the map" is your part of the skill. It can end without a map, and you decide whether it does.

- **"Name the destination."** What you hand on is turned into one spec, and the run implements it. That the destination is a spec is therefore given. Settle with the user what the spec has to cover.
- **"Stop and ask the user how they'd like to proceed."** Don't stop, and don't ask whether there should be a map. Decide it, and tell the user in this chat what you decided and why, in a sentence or two. If there is fog, name it and chart the map. If there is none, say plainly that this work needs no map and that they can still ask for one, and go on as under `Without a map`.
- **"Fire the research subagents."** Skip this step. The run starts an agent for every workable ticket, research included.
- **"it hand-resolves nothing"** holds only for a map. Without one, you settle every decision here, together with the user.
- **Claims**: leave every ticket unclaimed.
- **The map's Notes** begin with a line `**Source:**` that names the submitted issue and says whether this work is that issue or only mentions it. Without an issue it says "submitted as text", and the submitted text follows word for word as a quote, because later agents find it nowhere else. After that they list every decision that was made before the map existed, each with its reason, because "Decisions so far" only links tickets.

## Without a map

So far you have asked broadly, to find the open decisions. Now settle them:

1. **Grill in depth**, with `grilling` and `domain-modeling`, until no decision is open. What the user has already answered is settled, so don't ask it again.
2. **If fog turns up after all, or the user asks for a map**, say so and chart one, as the skill describes. This is possible until the briefing is published.
3. **Publish a briefing** once the user has confirmed that you have a shared understanding. That is the go-ahead, and you need no other. The briefing goes into an existing issue only if the text under `The work` names that issue and the work is exactly that issue. If so, read the issue again in a call before the one that writes, and look at what somebody else has changed in its body during this conversation, in the original text or in an old briefing: that goes into the new briefing, and where it contradicts what the user decided, ask the user. Right before you write, read the issue once more, and make its body the briefing, then the heading `## Original issue`, then the text that the body has at that moment, word for word. An issue without a body gets no such section. If the body already holds such a briefing, from an earlier run or from you, replace only that briefing. An `## Original issue` section below it stays as it is, word for word. Where there is none, add one that holds the old source line with any quote it has, word for word, unless that line names nothing but this issue. The issue's title, labels and comments stay untouched. Otherwise publish the briefing as a new issue without a triage label, or as `briefing.md` in the feature's folder, with a title that names the work. The next agent writes the spec from it and cannot ask about it, so whatever is missing will be guessed. The briefing has this form:

```markdown
**Source:** <the submitted issue, and whether this work is that issue or only mentions it. Otherwise: "submitted as text", followed by that text word for word as a quote>

## Problem

<what is wrong or missing today, and for whom>

## Decisions

<every decision of the session, one item each: what was decided and the reason, with the rejected alternative where there was a real one>

## Constraints

<facts that limit the solution, each with where it was found>

## Out of scope

<what was ruled out, and why>

## Open questions

<what was left open on purpose, and why. "None" otherwise>

## Pointers

<ADRs, glossary terms, code and prototypes that the next agent has to read, by path or address>
```

{{> commit}}

## Reporting

When the map, its tickets and their blocking edges are published and everything is committed, report `map` and the `workable` tickets. Without a map, report the `briefing` once it is published and everything is committed.

{{> workable}}

{{> report}}
