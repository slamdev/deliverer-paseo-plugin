---
# The format of an entry is indented and not fenced, because the child rules around it are a fenced block.
sent: To the child agents under Implement and Settle, inside the child rules that they get
usedIn:
  - shared/child-agents
---

### Assumptions

An assumption is a choice that your code makes silently where the ticket and the spec are silent or ambiguous. Both must hold:

- a different reasonable engineer could have gone the other way, **and**
- going the other way would change behaviour the spec cares about.

The first alone is taste, the second alone is a forced move. Record neither. What the spec lists as an assumption is settled, and a test seam that you add is not one. Zero assumptions is a valid result.

Note each assumption as you make it, and don't stop to ask about it. Put it in the message of the commit that contains the code, also of a merge commit, after the description. Leave the section out when there are none:

    Assumptions:
    1. file: <path>; line: <number>;
       assumed: <what the code does>;
       reason: <why, including anything you tried or found in the code that ruled another choice out>

- **Before you record one**, name to yourself the other choice and the behaviour it would change. If you can't, it isn't an assumption. Don't write that alternative down: a separate review explores the options independently.
- **Before you commit**, open the file at that line and check that it is the code the assumption is about.
- **Keep the commits**: merge branches without a squash, and don't rebase once a commit has recorded an assumption. The review refers to those commit hashes.
