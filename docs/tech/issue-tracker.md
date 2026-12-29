# The issue tracker

Issues, specs, tickets and maps are GitHub issues of this repository, worked with `gh`.

**Read one** with all that hangs on it:

```sh
gh issue view <n> --json number,url,title,body,labels,state,comments,parent,subIssues,blockedBy
```

It takes a pull request's number too: a `url` with `/pull/` in it means `gh pr view <n>` has the rest.

## Spec and tickets

- **The spec** is an issue of its own, titled `Spec: <what it is about>`, also where the work began as another issue.
- **Each ticket** is a sub-issue of the spec: `gh issue create --parent <spec>`. Its title starts with its place in the
  spec's dependency order, as in `01: <title>`. A commit's `Ticket:` trailer holds that place, not the issue number.

## Blocking

A blocker is a native GitHub dependency: `--blocked-by <n>,<n>` on `gh issue create`, or `--add-blocked-by <n>,<n>` on
`gh issue edit`. `blockedBy` goes on listing a blocker after it is closed, so read each one's `state`: a ticket is
unblocked once all are `CLOSED`.

This lists the workable tickets under a map or a spec, the first to take on top:

```sh
gh issue list -L 500 --json number,title,parent,assignees,blockedBy --jq '[.[] | select(.parent.number == <parent>
  and .assignees == [] and all(.blockedBy.nodes[]; .state == "CLOSED"))] | sort_by(.number)[] | "#\(.number) \(.title)"'
```

## Triage labels

Each triage role's label is the role's own name, and `gh label list` says what each means. A spec and each of its tickets
carry `ready-for-agent`.

**PRs as a request surface: no.**

## Wayfinding operations

- **Map**: an issue labelled `wayfinder:map`.
- **Ticket**: a sub-issue of the map, labelled `wayfinder:<type>`, its blockers set as under [Blocking](#blocking).
- **Frontier**: the workable tickets, which the command under [Blocking](#blocking) lists.
- **Claim**: `gh issue edit <n> --add-assignee @me`, before any other write.
