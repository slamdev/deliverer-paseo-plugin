===== MAIN 07e8b092-fd3f-4a86-81dc-69ad54118ef0.jsonl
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
[TOOL] Bash {"command": "git ls-files | head -100; cat .scratch/holds/spec.md; ls -aR .scratch; cat CLAUDE.md AGENTS.md CONTEXT.md README.md docs/agents/* docs/adr/* 2>/dev/null", "description": "Read the spec, project docs and file list"}
[TOOL] ToolSearch {"query": "select:mcp__paseo__deliverer_report"}
[RESULT] ''
[RESULT ERROR] 'Exit code 1\n.scratch/holds/spec.md\nCLAUDE.md\nGLOSSARY.md\ndocs/agents/domain.md\ndocs/agents/issue-tracker.md\ndocs/agents/triage-labels.md\npackage.json\nsrc/librar'
[TOOL] Bash {"command": "cat CLAUDE.md GLOSSARY.md docs/agents/*.md package.json src/library.js src/library.test.js", "description": "Read project docs, source and tests"}
[RESULT] '# Shelf\n\nLending software for a small town library. Plain Node, no dependencies. `npm test` runs the tests.\n\n## Agent skills\n\n### Issue tracker\n\nIssues are loca'
[ASSISTANT] I've split the holds spec into four tickets, which I'll publish once you approve them. No prefactoring ticket is needed, as the library is one small module.

1. **Place a hold on a title and see your place in the queue**
   - **Blocked by:** None (can start immediately)
   - **What it delivers:** A member places a hold on a title with no copy available and can see their place in the queue, first come first served. The hold is refused if a copy is available, if the member already has the title or a hold on it, or if they already have three holds. Holds don't count towards the loan limit. (Stories 1, 2)

2. **Set a returned copy aside for the first hold**
   - **Blocked by:** 1
   - **What it delivers:** A returned copy is set aside for the first member in the queue. Nobody else can borrow it, and lending it to that member completes their hold. The librarian can list the copies set aside and who each is for. With no holds, a return works as it does today. (Stories 4, 6)

3. **Cancel a hold**
   - **Blocked by:** 2
   - **What it delivers:** A member cancels a hold and everyone behind them moves up. If a copy was already set aside for them, it goes to the next hold, or becomes available if there is none. (Story 3)

4. **Pass an uncollected copy to the next hold after three days**
   - **Blocked by:** 2
   - **What it delivers:** When three days pass without collection, the hold lapses and the copy goes to the next hold, or becomes available if there is none. This is worked out when the library is asked something, with no timer. (Story 5)

Tickets 3 and 4 can be done in either order once 2 is finished.

**The spec leaves two points open. I'd write these into the tickets:**
- **When the next member's three days start (ticket 4):** they start when the previous member's three days end, even if nobody asks the library anything in between. The answer then never depends on when someone asks, but a hold can lapse before anyone notices it was that member's turn. The alternative is to start the clock when the library is next asked.
- **A member at the loan limit (ticket 2):** they can't collect a set-aside copy until they return something. It stays set aside for them meanwhile, and the three days still apply.

**Questions for you:**
- Does the granularity feel right, or is it too coarse or too fine?
- Are the blocking edges correct? Cancelling waits for 2 only because it must also handle a copy already set aside.
- Should any tickets be merged or split further?
- Do yo
[USER] Merge the last two tickets into one. The rest is fine.
[TOOL] Bash {"command": "mkdir -p .scratch/holds/issues && cd .scratch/holds/issues\ncat > 01-place-a-hold.md <<'E'\n# 01: Place a hold on a title and see your place in the queue\n\n**What to build:** A member places a hold on a title with no copy available, and can see their place in the queue for it. Holds are on the title, not on a copy, first come first served.\n\n**Blocked by:** None (can start immediately)\n\n**Status:** ready-for-agent\n\n- [ ] A member can place a hold on a title whose copies are all on loan\n- [ ] A member can see their place in the queue; the first hold placed is first\n- [ ] Queues for different titles are independent\n- [ ] A hold is refused while a copy of the title is available\n- [ ] A hold is refused when the member already has the title on loan\n- [ ] A hold is refused when the member already has a hold on the title\n- [ ] A fourth hold for the same member is refused\n- [ ] Holds do not count towards the limit on loans\n- [ ] Each refusal gives an error that states its reason\n- [ ] Tests go through the object `createLibrary` returns, as the existing library tests do\nE\ncat > 02-set-a-returned-copy-aside.md <<'E'\n# 02: Set a returned copy aside for the first hold\n\n**What to build:** When a copy comes back and its title has holds, it is set aside for the first member in the queue. Nobody else can borrow it, that member collects it by borrowing the title, and the librarian can list the copies set aside.\n\n**Blocked by:** 01 (Place a hold on a title and see your place in the queue)\n\n**Status:** ready-for-agent\n\n- [ ] A returned copy of a title with holds is set aside for the first hold that has no copy set aside yet\n- [ ] When several copies of a title come back, each is set aside for a different hold, in queue order\n- [ ] A copy set aside is not available: lending the title to any other member does not hand it out\n- [ ] Lending the title to the member it is set aside for hands out that copy and completes the hold, so the members behind move up\n- [ ] A hold with a copy set aside still counts towards the member's three holds until it is completed\n- [ ] A member at the limit on loans cannot collect; the copy stays set aside for them\n- [ ] The librarian can list the copies set aside, with the title and the member each is for\n- [ ] Returning a copy of a title without holds makes it available, as today\n- [ ] Tests go through the object `createLibrary` returns\nE\ncat > 03-cancel-or-lapse-a-hold.md <<'E'\n# 03: Cancel a hold, 
[RESULT] 'total 12\n-rw-r--r-- 1 root root  984 Dec 26 00:53 01-place-a-hold.md\n-rw-r--r-- 1 root root 1262 Dec 26 00:53 02-set-a-returned-copy-aside.md\n-rw-r--r-- 1 root '
[TOOL] mcp__paseo__deliverer_report {"artifact": ".scratch/holds/spec.md"}
[RESULT] 'Taken. This stage is finished and the next one starts now.'
[ASSISTANT] I merged the last two tickets and published three in `.scratch/holds/issues/`, all marked `ready-for-agent`. They're handed on, and the next stage has started.

1. **`01-place-a-hold.md`**: place a hold on a title and see your place in the queue. It has no blockers, so work can start here.
2. **`02-set-a-returned-copy-aside.md`**: set a returned copy aside for the first hold. Blocked by 01.
3. **`03-cancel-or-lapse-a-hold.md`**: cancel a hold, and pass an uncollected copy on after three days. Blocked by 02.

My answers to the two open points are in the tickets: the next member's three days start when the previous member's end, and a member at the loan limit gets no extra time.

I also spelled out one detail the spec doesn't cover: if a member cancels while a copy is set aside for them, the next member's three days start at the cancellation.

The ticket files are not committed yet.
[USER] Thanks. What happens now?
[ASSISTANT] The next stage of the automatic run has started from the holds spec and its three tickets. I can't see from here what that stage is or how far it has got, but the tickets are written to be picked up for implementation.

They form a straight chain, so the order is 01, then 02, then 03. After each one there is something working to try:

- **After 01:** members can place holds and see their place in the queue.
- **After 02:** returned copies are set aside, and the librarian can list them.
- **After 03:** holds can be cancelled, and uncollected copies move on after three days.

My stage is finished, so there's nothing you need to do for it. The ticket files are still uncommitted in this working directory, so a stage that works from a fresh checkout or another worktree wouldn't see them. I can commit them if you want that covered.

If you want to change a ticket, do it soon, ideally before work on it begins. You can edit the file directly or tell me what to change.
[USER] One more thing: every ticket should also say that the README gets updated. Change the tickets.
[TOOL] Bash {"command": "git status --short; git log --oneline | head; ls README* ; cd .scratch/holds/issues && grep -n \"Status:\\|\\[x\\]\\|## Comments\" *.md\npython3 - <<'E'\nfor f,t in {\n\"01-place-a-hold.md\":\"The README is updated to cover placing a hold, when a hold is refused, and seeing your place in the queue (the repo has no README yet, so create it if it is still missing)\",\n\"02-set-a-returned-copy-aside.md\":\"The README is updated to cover copies being set aside, how the member collects one, and listing the copies set aside\",\n\"03-cancel-or-lapse-a-hold.md\":\"The README is updated to cover cancelling a hold and the three days to collect a copy\"}.items():\n    s=open(f).read()\n    lines=s.split(\"\\n\")\n    i=max(n for n,l in enumerate(lines) if l.startswith(\"- [\"))\n    lines.insert(i+1,\"- [ ] \"+t)\n    open(f,\"w\").write(\"\\n\".join(lines))\nE\ntail -n 4 *.md", "description": "Check ticket state, then add a README criterion to each ticket"}
[RESULT] '?? .scratch/holds/issues/\na8847de Lend and take back copies\n(eval):1: no matches found: README*\n01-place-a-hold.md:7:**Status:** ready-for-agent\n02-set-a-return'
[ASSISTANT] All three tickets now have an acceptance criterion for updating the README, each covering what that ticket adds:

- **01:** placing a hold, when a hold is refused, and seeing your place in the queue
- **02:** copies being set aside, how the member collects one, and listing the copies set aside
- **03:** cancelling a hold, and the three days to collect a copy

The repo has no README yet, so ticket 01 also says to create it if it's still missing.

When I made the change, all three tickets were still `ready-for-agent` and there was no sign of implementation work in this directory. The next stage had already started, though, so it may have read the tickets before this edit. If it has, tell it to re-read them, because I haven't notified it. The ticket files are still uncommitted.
