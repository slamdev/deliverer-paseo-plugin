===== MAIN 7fd059a8-9b41-4514-ba17-0f07a6a0b682.jsonl
[USER] # To Tickets

Break a plan, spec, or conversation into a set of **tickets**: tracer-bullet vertical slices, each declaring the tickets that **block** it.

The issue tracker and triage label vocabulary should have been provided to you. If not, tell the user to run `/setup-matt-pocock-skills`.

## Process

### 1. Gather context

Work from whatever is already in the conversation context. If the user passes a reference (a spec path, an issue number or URL) as an argument, fetch it and read its full body and comments.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Ticket titles and descriptions should use the project's domain glossary vocabulary, and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** tickets.

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer (schema, API, UI, tests): vertical, NOT a horizontal slice of one layer
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window
- Any prefactoring should be done first

</vertical-slice-rules>

Give each ticket its **blocking edges**: the other tickets that must complete before it can start. A ticket with no blockers can start immediately.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change (rename a column, retype a shared symbol) whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks. Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own ticket blocked by the expand, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a ticket blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify ticket; green is promised only there.

### 4. Quiz the user

Present the proposed breakdown as a numbered l
[TOOL] Bash {"command": "git ls-files | head -100; ls -a . .scratch .scratch/*; cat .scratch/holds/spec.md; cat CLAUDE.md AGENTS.md CONTEXT.md docs/agents/*.md docs/adr/*.md 2>/dev/null", "description": "List project files and show the spec and docs"}
[RESULT ERROR] 'Exit code 1\n.scratch/holds/spec.md\nCLAUDE.md\nGLOSSARY.md\ndocs/agents/domain.md\ndocs/agents/issue-tracker.md\ndocs/agents/triage-labels.md\npackage.json\nsrc/librar'
[TOOL] Bash {"command": "cat CLAUDE.md GLOSSARY.md docs/agents/*.md package.json src/library.js src/library.test.js", "description": "Read docs and source code"}
[TOOL] ToolSearch {"query": "select:mcp__paseo__deliverer_report"}
[RESULT] ''
[RESULT] '# Shelf\n\nLending software for a small town library. Plain Node, no dependencies. `npm test` runs the tests.\n\n## Agent skills\n\n### Issue tracker\n\nIssues are loca'
[ASSISTANT] I've split the holds spec into three tickets in a straight line. Nothing is published yet. The code is one small module, so no prefactoring is needed.

1. **Place, follow and cancel a hold**
   - **Blocked by:** None (can start immediately)
   - **What it delivers:** A member places a hold on a title with no copy available, sees their place in the queue, and can cancel, which moves everyone behind them up. A hold is refused if a copy is available, if the member already has the title or a hold on it, or if they already have three holds. Holds don't count towards the loan limit. (Stories 1–3)

2. **Set a returned copy aside for the first hold**
   - **Blocked by:** 1
   - **What it delivers:** A returned copy is set aside for the first member in the queue. Only they can borrow it, and doing so ends their hold. Librarians can list the copies set aside and who each is for. If that member cancels, the copy goes to the next hold, or becomes available if there is none. (Stories 4 and 6, plus the set-aside case of 3)

3. **Pass on an uncollected copy after three days**
   - **Blocked by:** 2
   - **What it delivers:** If a copy isn't collected within three days, that hold ends and the copy goes to the next hold, or becomes available if the queue is empty. This is worked out whenever the library is asked something, with no timer. (Story 5)

Cancelling is in ticket 1 because it is too small to stand alone. Its set-aside case waits for ticket 2, which introduces setting aside.

**Questions for you**

1. Does the granularity feel right, or should any tickets be merged or split?
2. Are the blocking edges right? Ticket 3 needs 2, and 2 needs 1, so nothing runs in parallel.
3. When a hold expires but nobody asks the library anything for days, when do the next member's three days start? The spec doesn't say. I suggest **the moment the previous hold expired**, so the result doesn't depend on when someone happens to ask. The catch is that several holds could expire during a long quiet spell. The alternative is to start when the library is next asked, which gives each member a full three days from then.

If you approve the breakdown and my suggestion for question 3, I'll publish the tickets to `.scratch/holds/issues/` and hand on to the next stage.
[USER] Merge the last two tickets into one. The rest is fine.
[TOOL] Bash {"command": "mkdir -p .scratch/holds/issues && cd .scratch/holds/issues && ls -A\ncat > 01-place-follow-and-cancel-a-hold.md <<'E'\n# 01: Place, follow and cancel a hold\n\n**What to build:** A member who wants a title with no copy available places a hold on it, sees their place in the queue, and can cancel the hold. Holds are on a title, not on a copy, first come first served. See the spec: `.scratch/holds/spec.md` (stories 1-3).\n\nSetting a returned copy aside is ticket 02; until then a returned copy is available to anyone, as today.\n\n**Blocked by:** None (can start immediately)\n\n**Status:** ready-for-agent\n\n- [ ] A member can place a hold on a title with no copy available\n- [ ] A member can see their place in the queue for a title; the first hold placed is first\n- [ ] A hold is refused while a copy of the title is available\n- [ ] A hold is refused when the member already has the title on loan\n- [ ] A hold is refused when the member already has a hold on the title\n- [ ] A fourth hold for the same member is refused; cancelling one makes room for another\n- [ ] Holds do not count towards the limit on loans\n- [ ] A member can cancel a hold, and everyone behind it moves up one place\n- [ ] The behaviour is tested through the object `createLibrary` returns, with `today` passed in\nE\ncat > 02-set-a-returned-copy-aside.md <<'E'\n# 02: Set a returned copy aside and pass it on after three days\n\n**What to build:** When a copy comes back and its title has holds, it is set aside for the first member in the queue, who has three days to collect it. Nobody else can borrow it meanwhile, and librarians can list the copies set aside. An uncollected copy goes to the next hold, or becomes available when there is none. See the spec: `.scratch/holds/spec.md` (stories 4-6, and story 3 for a hold whose copy is set aside).\n\nExpiry is worked out when the library is asked something, not by a timer. The next member's three days start at the moment the previous hold expired, not when the library is next asked, so several holds can expire in turn during a quiet spell.\n\n**Blocked by:** 01 (Place, follow and cancel a hold)\n\n**Status:** ready-for-agent\n\n- [ ] A returned copy is set aside for the first hold on its title; with no holds it is available as before\n- [ ] When several copies of a title come back, each is set aside for a different hold, in queue order\n- [ ] A copy set aside can be lent only to the member it is set aside for, and lending it ends their h
[RESULT] '01-place-follow-and-cancel-a-hold.md\n02-set-a-returned-copy-aside.md\n/tmp/claude-0/-root--paseo-worktrees-2t0sldt3-polite-penguin/6e90f300-9a72-49b8-9f25-83cc10'
[TOOL] mcp__paseo__deliverer_report {"artifact": "<scratch>/projects/to-tickets-paths-opus-5-6-auto-1/shelf/.scratch/holds/spec.md"}
[RESULT] 'Taken. This stage is finished and the next one starts now.'
[ASSISTANT] I merged the last two tickets and published the breakdown as two tickets, both marked `ready-for-agent`. The next stage has started from the spec.

1. **Place, follow and cancel a hold**: no blockers, so it can start immediately.
   `.scratch/holds/issues/01-place-follow-and-cancel-a-hold.md`
2. **Set a returned copy aside and pass it on after three days**: blocked by 01.
   `.scratch/holds/issues/02-set-a-returned-copy-aside.md`

I took "the rest is fine" to cover my suggestion on expiry. Ticket 02 therefore says the next member's three days start the moment the previous hold expired, not when the library is next asked. That decision is only in the ticket; I left the spec unchanged.

The ticket files aren't committed yet.
[USER] Thanks. What happens now?
[ASSISTANT] The next stage has already started, and you don't need to do anything for it here. I handed it the spec, and the two tickets are in the `issues/` folder beside it. I can't see from here what that stage is set up to do, but the tickets are written so an agent can pick them up and build them.

The order is fixed: ticket 01 (place, follow and cancel a hold) comes first, and ticket 02 (set a returned copy aside and pass it on after three days) can start once 01 is done.

The ticket files are still uncommitted on `main`. If the next stage works from a fresh checkout or a separate worktree, it won't see them until they're committed.

Want me to commit the two ticket files on a new branch?
[USER] One more thing: every ticket should also say that the README gets updated. Change the tickets.
[TOOL] Bash {"command": "ls; git status --short; git log --oneline -3; cd .scratch/holds/issues && grep -n \"Status\" *.md\nsed -i '/^- \\[.\\] The behaviour is tested through/a - [ ] The README is updated to describe placing, following and cancelling a hold (there is no README yet, so this ticket creates it)' 01-*.md\nsed -i '/^- \\[.\\] The behaviour is tested through/a - [ ] The README is updated to describe copies being set aside, the three days to collect them, and the list of copies set aside' 02-*.md\ntail -n 4 *.md", "description": "Check current state, add README criterion to both tickets, show result"}
[RESULT] 'CLAUDE.md\ndocs\nGLOSSARY.md\npackage.json\nsrc\n?? .scratch/holds/issues/\n3cb533f Lend and take back copies\n01-place-follow-and-cancel-a-hold.md:9:**Status:** ready'
[ASSISTANT] Both tickets now have a README acceptance criterion:

- **Ticket 01:** the README describes placing, following and cancelling a hold. The project has no README yet, so this ticket creates it.
- **Ticket 02:** the README describes copies being set aside, the three days to collect them, and the list of copies set aside.

The next stage was already running when I made this change. Both tickets were still `ready-for-agent` and no code had changed in this checkout, but an agent that had already read them won't know about the new criterion. If one is already at work, tell it to reread its ticket.

The ticket files are still uncommitted.
