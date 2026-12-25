/to-tickets The spec: .scratch/holds/spec.md

---

# How this session runs

This session is one stage of an automatic run. The human reads and answers in this chat.

## Handing on

This stage hands on the tickets, published on the issue tracker. Its artifact is the spec the tickets belong to.

When it is published, call the tool `deliverer_report` once with its path or URL. The next stage starts at that moment, so never call it while you still wait for the human.