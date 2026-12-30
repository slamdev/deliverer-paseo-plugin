---
sent: To the agents of Settle, Review and Merge, which answer and resolve threads on the PR
values:
  threadsAreAssumptions: Whether the threads are for assumptions
  threadsAreFindings: Whether the threads are for Review's findings
  threadsAreComments: Whether the threads are the comments of others, which Merge answers
usedIn:
  - stages/settle
  - stages/review
  - stages/merge
---

- **GitHub**: `gh api graphql --paginate -F owner='{owner}' -F repo='{repo}' -F n=<n> -f query='query($owner:String!,$repo:String!,$n:Int!,$endCursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$n){reviewThreads(first:100,after:$endCursor){nodes{id isResolved comments(first:50){nodes{databaseId body{{#threadsAreComments}} author{login} url{{/threadsAreComments}}}}} pageInfo{hasNextPage endCursor}}}}}'` lists the threads. Reply to the first comment of one: `gh api --method POST 'repos/{owner}/{repo}/pulls/<n>/comments/<databaseId>/replies' -F body=@<file>`. Resolve it: `gh api graphql -f id=<thread id> -f query='mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}'`. `unresolveReviewThread` reopens it.
- **On GitHub's PR itself** a comment has no thread. {{#threadsAreComments}}Answer it with a further comment that begins with its address, and hide nothing. `gh pr view <n> --json comments` lists them, each with its author and address.{{/threadsAreComments}}{{^threadsAreComments}}Post the {{#threadsAreAssumptions}}verdict{{/threadsAreAssumptions}}{{#threadsAreFindings}}answer{{/threadsAreFindings}} as a further comment, with the address of the first one as its second line. Then hide the first as resolved: `gh api graphql -f id=<comment id> -f query='mutation($id:ID!){minimizeComment(input:{subjectId:$id,classifier:RESOLVED}){minimizedComment{isMinimized}}}'`. `gh pr view <n> --json comments` gives its id, and whether it is hidden. `unminimizeComment` shows it again.{{/threadsAreComments}}
- **GitLab**: `glab api --method POST 'projects/:fullpath/merge_requests/<iid>/discussions/<id>/notes' -F body=@<file>`, then `glab api --method PUT 'projects/:fullpath/merge_requests/<iid>/discussions/<id>?resolved=true'`. `resolved=false` reopens it.
