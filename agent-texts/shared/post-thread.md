---
sent: To the stage agents that post threads on the PR
values:
  threadsAreAssumptions: Whether the threads are for assumptions
  threadsAreFindings: Whether the threads are for Review's findings
usedIn:
  - shared/post-assumptions
  - stages/review
---

{{#threadsAreFindings}}Anchor to the line in the current head that the finding is about.{{/threadsAreFindings}}{{#threadsAreAssumptions}}Later commits move lines, so find the recorded line's text in the current head and anchor there.{{/threadsAreAssumptions}} If the diff doesn't include that line, anchor to the file. If the diff doesn't include the file, post on the PR itself.

Write each body to a file in a `mktemp -d` directory and pass the file, so that the shell can't mangle quotes or backticks:

- **GitHub**: `gh api --method POST 'repos/{owner}/{repo}/pulls/<n>/comments' -F body=@<file> -f commit_id=<head sha> -f path=<path> -F line=<line> -f side=RIGHT`. For a file anchor, replace `line` and `side` with `-f subject_type=file`. On the PR itself: `gh pr comment <n> --body-file <file>`.
- **GitLab**: `glab api --method POST 'projects/:fullpath/merge_requests/<iid>/discussions' -F body=@<file> -F 'position={...}'`, with `position_type`, `new_path`, `old_path`, `new_line` and the three SHAs from `merge_requests/<iid>/versions`. An unchanged line also needs `old_line`. For a file anchor, use `"position_type":"file"` and no line numbers. On the PR itself, leave `position` out.

If a post fails, check whether the comment landed before you retry.
