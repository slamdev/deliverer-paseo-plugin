---
sent: To the stage agents that read or publish issues
values:
  isFirstStage: Whether this is Refine, which starts from the typed work and not from an issue or file of the run
usedIn:
  - stages/implement
  - stages/map-agent
  - stages/pr
  - stages/refine
  - stages/settle
  - stages/spec
  - stages/ticket-agent
  - stages/tickets
  - stages/trim
---

## The tracker

The repository's tracker doc says where issues live and how to work with them. `CLAUDE.md` or `AGENTS.md` points to it. If there is none, do not send the user to a setup command, even if a skill says so. {{#isFirstStage}}Ask them, together with your first questions, where this run publishes: as issues on the repository's forge, or as Markdown files under `.scratch/<feature-slug>/`.{{/isFirstStage}}{{^isFirstStage}}Publish where your input is: as issues on the same forge, or as Markdown files beside it.{{/isFirstStage}}
