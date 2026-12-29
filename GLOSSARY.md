# deliverer-paseo-plugin

Paseo plugin that runs the Matt Pocock skills flow as one run per workspace.

## Language

**Run**:
One pass of the skills flow for one piece of work, bound to one workspace.
_Avoid_: Job, pipeline, session

**Stage**:
One step of a run: Refine, Work the map, Spec, Trim, Tickets, Implement, Settle, Review, PR or Ship.
_Avoid_: Phase, step

**Trim**:
The stage that checks a finished spec for parts that are not needed or could be simpler, and drops or simplifies those the human agrees to.
_Avoid_: Spec review, simplify, challenge

**Settle**:
The stage that checks every assumption, has the human accept or overrule it, and has the overruled ones changed.
_Avoid_: Assumption review, adjudication

**Review**:
The optional stage that has reviewers look at the finished code, and has what they rightly find fixed.
_Avoid_: Code review, which is a part of Implement, and Harden

**Ship**:
The last stage of a run with a PR. It takes the PR through its reviews and the merge to a verified rollout.
_Avoid_: Land, and Merge or Rollout, which are parts of it

**Stage agent**:
An agent that the plugin itself starts to do a stage. On Work the map these are the ticket agents and the map agent.
_Avoid_: Main agent, parent agent

**Run tab**:
The plugin's tab in a workspace, where the human follows its run and answers.
_Avoid_: Run panel, dashboard

**Question round**:
The questions an agent asks the human in one go, each with a recommended answer.
_Avoid_: Form, questionnaire, batch

**Question sheet**:
The place under a chat in the Run tab where the human answers a question round, one question at a time.
_Avoid_: Form, question card, dialog

**Question tool**:
The plugin tool an agent calls to ask a question round.
_Avoid_: Ask tool

**Workable ticket**:
A ticket of a map that is open, unblocked and unclaimed.
_Avoid_: Ready ticket, frontier ticket, available ticket

**Ticket agent**:
The agent that works exactly one ticket of a map.
_Avoid_: Worker, map ticket agent

**Map agent**:
The agent that reads a whole map once no ticket is waiting or being worked, and decides with the human whether the map is complete.
_Avoid_: Coordinator, fog agent, closing agent

**Child agent**:
An agent started by a stage agent, or by one of its child agents, for what a skill calls a subagent.
_Avoid_: Subagent, helper

**Implementer**:
Any child agent under Implement, Settle, Review or Ship that is not a reviewer: one that builds a ticket, changes what was overruled, fixes a finding or a comment, merges, explores or reviews.
_Avoid_: Worker, coder

**Reviewer**:
A child agent under Review that looks at the whole PR and reports findings: Claude's code review, Claude's security review or a custom reviewer.
_Avoid_: Implementer, which covers the agents that review under Implement, and PR reviewer

**Custom reviewer**:
A reviewer whose name, prompt and settings row the human writes in the settings.
_Avoid_: Own reviewer, external reviewer

**PR reviewer**:
A person or bot whom the human names to review the PR on the forge.
_Avoid_: Reviewer, which is a child agent under Review

**Green light**:
A PR reviewer's word that nothing is left to change, as an approval on the forge or as a comment.
_Avoid_: Approval, which is only one of its forms

**Child workspace**:
A workspace that a run's agent created and a child agent works in. It belongs to the run, but is not the run's workspace.
_Avoid_: Implementer workspace, hidden workspace

**Settings row**:
The provider, model, thinking level and mode for one stage's agents, for implementers or for one reviewer. The Default row stands in for every stage whose own row is off.
_Avoid_: Profile, preset, agent config

**Refused start**:
A `/deliver` that was turned down before anything started, with the reasons shown. It is not a run, so it does not use up the workspace's one run.
_Avoid_: Failed run, blocked run, start error

**Tried skills**:
The one version of Matt Pocock's skills that a version of the plugin ships and was tried with.
_Avoid_: Skills checkout, pinned skills, bundled skills

**Skills source**:
Where a run takes its skills from: the tried skills, or a local directory the human names in the settings.
_Avoid_: Skills repo, skills checkout

**Run outline**:
The list in the Run tab of a run's stages, their agents and the tickets that wait to start, each with its state. It stands beside the chat, and on a phone the two take turns.
_Avoid_: Sidebar, tree, agent list

**Handoff suffix**:
The plugin's own text in an agent's first prompt, after the skill's text where the stage has a skill. It says what the agent works on, where the run differs from the skill, and what to hand on.
_Avoid_: Stage prompt, wrapper, instructions

**Agent text**:
A text that the plugin has ready for an agent: a handoff suffix, a message, or the description of an agent tool. What a tool answers is not one.
_Avoid_: Prompt text, template, instructions

**Report tool**:
The plugin tool an agent calls once to hand on what its stage produced, which moves the run on.
_Avoid_: Result tool, handoff tool

**Child rules**:
The fixed text a stage agent copies into the prompt of every child agent it starts, except a reviewer.
_Avoid_: Child suffix, subagent prompt

**Briefing**:
What Refine hands on when it charts no map: the problem and every decision, for a Spec agent that saw none of the conversation.
_Avoid_: Summary, brief, PRD

**Assumption**:
A choice an agent made alone where its input left it open, and where another reasonable choice would change behaviour the spec cares about. One that the spec lists is settled for the agents that build it.
_Avoid_: Fork, guess, gap, open question

**Verdict**:
What the human decides about an assumption: accept or overrule.
_Avoid_: Ruling, resolution

**Finding**:
A bug, security hole or nit that a reviewer reports, or that an agent under Review notices. It counts once the stage's agent has confirmed it.
_Avoid_: Comment, issue

**Waiting for the human**:
The state of an agent, stage or run that goes on only once the human answers or writes. An agent that waits for its child agents or a command is running instead.
_Avoid_: Blocked, paused, idle, needs input

**Usage limit**:
A provider's refusal to go on with an agent, because its account has used up what it may use for now. Short-term throttling counts too.
_Avoid_: Rate limit, quota, spend limit

**Reminder**:
The plugin's message to an agent that stopped without a question round and without a report.
_Avoid_: Nudge, ping, retry

**Cut-off agent**:
An agent whose turn a restart of Paseo ended before it was done.
_Avoid_: Interrupted agent, crashed agent, failed agent

**Unreadable run**:
A run whose stored form the installed version of the plugin cannot read, most often because a newer version wrote it. It counts as failed until a version that can read it is installed.
_Avoid_: Lost run, corrupt run, broken run

**Continue**:
The control that lets the stopped and failed agents of a run go on with their conversations.
_Avoid_: Resume, restart

**Retry**:
The control that replaces one stage, ticket or map agent with a fresh one, which carries on from what the old one left behind.
_Avoid_: Restart, rerun

**Replaced agent**:
An agent whose place a fresh one took through Retry. Its chat stays, and its reports no longer count.
_Avoid_: Discarded agent, old agent
