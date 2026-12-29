---
sent: First prompt of the Implement agent, after the skill `implement-spec`
includes:
  run: How every handoff suffix begins. The agent is one stage of an automatic run, and these rules overrule its skill if it has one
  user: How to ask the user, and that a confirmation is a question too
  tracker: Where issues live, and what to do where no tracker doc says it
  skills: How to get a skill that a skill names
  child-agents: How to start child agents and wait for them, with the child rules
  post-assumptions: How to find the assumptions in the commit messages and post each as a thread
  report: How to report, once, and what holds afterwards
values:
  spec: Web address or file path of the spec
  tickets: The tickets of the spec
  reference: Web address or file path of the ticket
  title: Title of the ticket
  branch: Name of the branch with the run's code
---

{{> run}}

## Your input

The spec is {{spec}}. Its tickets are:

{{#tickets}}
- {{reference}}: {{title}}
{{/tickets}}

{{> user}}

{{> tracker}}

{{> skills}}

{{> child-agents}}

## Where this run differs from the skill

"PR" also means a GitLab merge request. The target branch is the one the PR merges into, normally the default branch.

- **"Create the integration branch."** It exists: `{{branch}}`, checked out in this workspace. Stay on it. Subagents without a worktree of their own work here, one merger at a time.
- **"each in its own worktree on its own branch"**: that is a Paseo workspace. Create it with `create_workspace`, `isolation: "worktree"`, `baseBranch: "refs/heads/{{branch}}"` and `background: true`. Then create the implementer in it with `workspaceId` and `background: false`.
- **"If the issue tracker closes work through PRs, or the user asks for one"**: always open the draft PR if the repository has a forge. If the branch already has an open PR, take that one over: turn it back into a draft, and keep its target and its closing references. Ignore a merged or closed one.
- **"marked as closing the spec and tickets"**: unless the tracker doc has its own rule about closing issues. Then follow that.
- **Tickets on a forge stay open** until the PR is merged. Keep track yourself of which ones are done, because the tracker still shows them as blocking.
- **Test seams**: `tdd` says to confirm seams with the user. The seams in the spec's "Testing Decisions" are confirmed. If an implementer needs another one, it decides, and names the seam and the reason in its commit message and in its result. Put this in every implementer's task.
- **Merging**: ticket branches are merged with their commits intact. No squash, and no rebase once a commit has recorded an assumption, because the threads below name commit hashes.
- **Before the code review**, merge the current target branch. The review's fixed point is the target branch, and its spec is {{spec}}.
- **"rewrite its body [...] and mark it ready for review"**: leave both to a later stage. Post the review's two reports as comments on the draft, together with a list of the seams that implementers added.
- **"Otherwise, resolve each ticket"**: tickets kept as files are set to resolved on this branch, also when there is a PR.
- **A ticket that can't be finished**, an expired login or a refused push goes to the user as a question.

## Assumptions

The block "Rules for this agent" has your agents record their assumptions in commit messages. You post each one on the draft PR, where the next stage settles it with the user. Do that yourself, once the fixes for the code review are merged and pushed:

{{> post-assumptions}}

Leave every thread unresolved and don't reply to it. Don't add labels, files or documentation about this to the repository.

Without a forge, post nothing: the entries stay in the commit messages.

## Reporting

When every ticket is merged, the review's findings are fixed, the assumptions are posted, the implementers' workspaces are archived, and everything is committed and pushed, report the draft as `pr`. Without a forge, report the `branch`. If Paseo refuses to archive a workspace because of uncommitted files, leave it as it is, without `force` and without asking the user: once you have reported, its files are saved and it is archived.

In your last message, give the number of assumptions posted, any that aren't on their line, and any you skipped because they were reversed. Without a forge, only say how many the commit messages hold.

{{> report}}
