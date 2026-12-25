# The issue tracker

Issues, specs and tickets live as GitHub issues on
[`slamdev/deliverer-paseo-plugin`](https://github.com/slamdev/deliverer-paseo-plugin). Every
operation goes through the `gh` CLI, which infers the repo from `git remote -v` inside a clone. Multi-line bodies go in
a heredoc.

**db id.** The sub-issue and dependency APIs below take an issue's numeric **database id**, which
`gh api repos/slamdev/deliverer-paseo-plugin/issues/<n> --jq .id` returns — a different number from the `#number` the UI
shows.

## Spec and tickets

- **The spec** is a plain issue. Its body carries the spec; its number is what `implement-spec` is pointed at.
- **Each ticket** is a sub-issue of the spec: `gh issue create --parent <spec> ...`, or
  `gh issue edit <spec> --add-sub-issue <ticket>` afterwards (`gh` 2.94+). On older `gh`:
  `gh api --method POST repos/slamdev/deliverer-paseo-plugin/issues/<spec>/sub_issues -F sub_issue_id=<ticket-db-id>`.
  Where sub-issues aren't enabled, put `Part of #<spec>` at the top of the ticket body.
- **Ticket numbering.** Tickets are numbered in dependency order within the epic (`01`, `02`, …) in the title. That
  number is what a commit's `Ticket:` trailer refers to — the GitHub issue number is a separate thing.

## Declaring what blocks a ticket

GitHub's **native issue dependencies** are the canonical, UI-visible representation:

```sh
gh api --method POST repos/slamdev/deliverer-paseo-plugin/issues/<ticket>/dependencies/blocked_by -F issue_id=<blocker-db-id>
```

GitHub then reports `issue_dependencies_summary.blocked_by`, counting open blockers only — the live gate on whether a
ticket can start. A ticket is unblocked when every blocker is closed. Where dependencies aren't available, fall back to
a `Blocked by: #<n>, #<n>` line at the top of the ticket body.

## Pull requests as a request surface

**PRs as a request surface: no.**

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42` and
fall back to `gh issue view 42`.

## When a skill says…

- **"publish to the issue tracker"** → create a GitHub issue.
- **"fetch the relevant ticket"** → `gh issue view <n> --json number,title,body,labels,comments`.
- **"set the issue's status"** → apply the matching GitHub label from [triage labels](#triage-labels).

## Triage labels

Every triage role is labelled with its own name, the categories `bug` and `enhancement` and the states `needs-triage`,
`needs-info`, `ready-for-agent`, `ready-for-human` and `wontfix`. A spec and each of its tickets carry
`ready-for-agent`.

## Wayfinding operations

Used by `/wayfinder`.

- **Map**: an Issue labelled `wayfinder:map`.
- **Ticket**: a child Task of the map, labelled `wayfinder:<type>`.
- **Blocking**: ([Blocking](#declaring-what-blocks-a-ticket)).
- **Frontier**: the map's children ([sub issues](#spec-and-tickets) lists them), less the closed, the assigned and
  those whose blocked by an open issue; the lowest number goes first.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
