---
sent: To the agents of Implement and Settle, which post the assumptions
includes:
  post-thread: Where a thread on the PR belongs, and the commands that post it
usedIn:
  - stages/implement
  - stages/settle
---

1. **Collect them.** Read every commit message on this branch that isn't on the current target branch, in full, and collect the `Assumptions:` entries. If a later commit removed or reversed an assumption, skip it.
2. **Read all existing comments on the PR**, every page, those on lines and files as well as those on the PR itself. Skip any assumption that is already posted.
3. **Post each remaining one as its own resolvable thread**, with this body:

       ASSUMPTION (<full commit hash>)

       <the entry, verbatim>

   {{> post-thread}}

4. **Read the comments back** and confirm that each assumption has exactly one.
