# deliverer-paseo-plugin

Paseo plugin that runs the Matt Pocock skills flow as one run per workspace.

## Language

### Runs

**Run**:
One pass of the skills flow for one piece of work, bound to one workspace.
_Avoid_: Job, pipeline, session

**Human**:
The person whose run it is. Only text that an agent of a run reads calls them the user.
_Avoid_: User, in all other text

**Refused start**:
A `/deliver` that was turned down before anything started, with the reasons shown. It is not a run, so it does not use up the workspace's one run.
_Avoid_: Failed run, which is one that did start

**Unreadable run**:
A run whose stored form the installed version of the plugin cannot read, most often because a newer version wrote it. It counts as failed until a version that can read it is installed.
_Avoid_: Corrupt run

**Tried skills**:
The one version of Matt Pocock's skills that a version of the plugin ships and was tried with.
_Avoid_: Bundled skills, pinned skills

**Skills source**:
Where a run takes its skills from: the tried skills, or a local directory the human names in the settings.

**Settings row**:
The provider, model, thinking level and mode for one stage's agents, for implementers or for one reviewer. The Default row stands in for a stage's row that is off. Implementers without a row of their own get Implement's.
_Avoid_: Profile, preset

### Phases and stages

**Phase**:
A group of stages that follow each other in a run: Plan (Refine to Tickets), Build (Implement to PR) or Ship (Merge and Rollout). A run without a forge has no Ship.
_Avoid_: Stage, which is a part of a phase

**Stage**:
One step of a run: Refine, Work the map, Spec, Trim, Tickets, Implement, Settle, Review, PR, Merge or Rollout.
_Avoid_: Phase, step

**Task**:
The work of one agent under a stage. Tasks of one stage can run in parallel. A map's ticket of the type `task` is something else.

**Trim**:
The stage that checks a finished spec for parts that are not needed or could be simpler, and drops or simplifies those the human agrees to.

**Settle**:
The stage that checks every assumption, has the human accept or overrule it, and has the overruled ones changed.

**Review**:
The optional stage that has reviewers look at the finished code, and has what they rightly find fixed.
_Avoid_: Code review, which is a part of Implement and the name of one reviewer

**Merge**:
The stage that takes a finished PR through its reviews to the merge, which only the human's word allows.

**Rollout**:
The last stage of a run whose PR was merged. It verifies that the merged change has really arrived where the repository rolls it out.
_Avoid_: Ship, which is the phase of Merge and Rollout

### Agents

**Stage agent**:
An agent that the plugin itself starts to do a stage. On Work the map these are the ticket agents and the map agent.
_Avoid_: Parent agent, which can also be a child agent

**Child agent**:
An agent started by a stage agent, or by one of its child agents, for what a skill calls a subagent. Text that an agent of a run reads says subagent too.
_Avoid_: Subagent, which in all other text is one that a provider runs inside an agent

**Child workspace**:
A workspace that a run's agent created and a child agent works in. It belongs to the run, but is not the run's workspace.

**Implementer**:
Any child agent under Implement, Settle, Review or Merge that is not a reviewer, also one that only merges, explores or reviews.
_Avoid_: Worker

**Reviewer**:
A child agent under Review that looks at the whole PR and reports findings: Claude's code review, Claude's security review or a custom reviewer.

**Custom reviewer**:
A reviewer whose name, prompt and settings row the human writes in the settings.

**PR reviewer**:
A person or bot whom the human names to review the PR on the forge.
_Avoid_: Reviewer, which is a child agent under Review

### Maps

**Map**:
What Refine charts when too much is open to settle in one conversation: an issue or file, with a ticket under it for each question to answer before the spec. The tickets of the stage Tickets are others: they are work to build.

**Workable ticket**:
A ticket of a map that is open, unblocked and unclaimed.
_Avoid_: Frontier ticket, ready ticket

**Ticket agent**:
The agent that works exactly one ticket of a map.
_Avoid_: Worker

**Map agent**:
The agent that reads a whole map once no ticket is waiting or being worked, and decides with the human whether the map is complete.

### Handing on

**Agent text**:
A text that the plugin has ready for an agent: a handoff suffix, a message, or the description of an agent tool. What a tool answers is not one.
_Avoid_: Prompt text, template

**Handoff suffix**:
The plugin's own text in an agent's first prompt, after the skill's text where the stage has a skill. It says what the agent works on, where the run differs from the skill, and what to hand on.
_Avoid_: Stage prompt

**Child rules**:
The fixed text that goes into the prompt of every child agent, except a reviewer.

**Report tool**:
The plugin tool an agent calls once to hand on what its stage produced, which moves the run on.

**Briefing**:
What Refine hands on when it charts no map: the problem and every decision, for a Spec agent that saw none of the conversation.
_Avoid_: Brief, and summary, which a finished run has

**Assumption**:
A choice an agent made alone where its input left it open, and where another reasonable choice would change behaviour the spec cares about. One that the spec lists is settled for the agents that build it.
_Avoid_: Guess, open question

**Verdict**:
What the human decides about an assumption: accept or overrule.

**Finding**:
A bug, security hole or nit that a reviewer reports, or that an agent under Review notices. It counts once the stage's agent has confirmed it.
_Avoid_: Comment, issue

**Green light**:
A PR reviewer's word that nothing is left to change, as an approval on the forge or as a comment.
_Avoid_: Approval, which is only one of its forms

### Run tab

**Run tab**:
The plugin's tab in a workspace, where the human follows its run and answers.
_Avoid_: Run panel

**Run outline**:
The list in the Run tab of a run's stages, grouped by phase, with their agents and the tickets that wait to start, each with its state. A phase shows no state. It stands beside the chat, and on a phone the two take turns.
_Avoid_: Sidebar, which is Paseo's own, and tree

**Question round**:
The questions an agent asks the human in one go, each with a recommended answer.
_Avoid_: Form, batch

**Question sheet**:
The place under a chat in the Run tab where the human answers a question round, one question at a time.
_Avoid_: Form, dialog

**Question tool**:
The plugin tool an agent calls to ask a question round.
_Avoid_: Ask tool

### Stats

**Stats**:
What the run outline shows of the work done: working time, elapsed time, cost, provider, model and thinking level. Each line counts everything below it, replaced agents included.
_Avoid_: Usage, which is what a usage limit is about, and metrics

**Working time**:
The time in which at least one of the agents that a line counts was in a turn. Parallel work counts once, and waiting between turns does not count.
_Avoid_: Duration, time spent

**Elapsed time**:
The time from the start to the finish, with all waiting included. What an agent does after its stage has finished does not extend it.
_Avoid_: Duration, total time

**Cost**:
What the work of an agent costs in US dollars by its provider's own estimate, which on a subscription is not what the human pays.
_Avoid_: Price, spend

### Stopping and going on

**Waiting for the human**:
The state of an agent, stage or run that goes on only once the human answers or writes. An agent that waits for its child agents or a command is running instead.
_Avoid_: Blocked, paused, idle, needs input

**Usage limit**:
A provider's refusal to go on with an agent, because its account has used up what it may use for now. Short-term throttling counts too.
_Avoid_: Rate limit, quota

**Cut-off agent**:
An agent whose turn a restart of Paseo ended before it was done.
_Avoid_: Interrupted agent, and failed agent, which is a state of its own

**Reminder**:
The plugin's message to an agent that stopped without a question round and without a report.
_Avoid_: Nudge

**Continue**:
The control that lets the stopped and failed agents of a run go on with their conversations.
_Avoid_: Resume, restart

**Retry**:
The control that replaces one stage agent with a fresh one, which carries on from what the old one left behind.
_Avoid_: Restart, rerun

**Replaced agent**:
An agent whose place a fresh one took through Retry. Its chat stays, and its reports no longer count.
_Avoid_: Old agent
