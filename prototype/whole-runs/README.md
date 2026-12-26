# Two whole runs with a real Claude, as recorded

The scripts that drove one Simple and one Complex run on 2026-12-26, and what they recorded. To learn from, never to
merge. The runs themselves are described in the comments of issue #97.

- `<route>/scripts/`: as they were run, from the root of a worktree with a running throwaway Paseo. Those of `complex/`
  are the newer ones. They are quick work: no tests, and names such as the workspace's are written into them.
- `<route>/steps.jsonl`: every step, what showed that it was done, and whether it needed judgement.
- `<route>/rounds.json`: every question round with its answers and the sheet's line.
- `<route>/numbers.json`: time, tokens and cost per agent.
- `for-the-next-run.md`: what the first run told the second.
- `<route>/evidence/`: what the seven points of "Passed means" were judged by, for the tests of a harness's verdict.
  - `stored-run/`: the stored run when each stage began, around the restart, and at the end.
  - `agents.json`: Paseo's details of every agent: model, mode, parent, times. Paseo had forgotten the cost of some.
  - `chats.json`: the order of messages and tool calls of every agent. Only the names of the tools are kept, and the
    first 80 characters of a user message, which is enough to tell who continued an agent after the restart.
  - `restart.json`: which agents the restart cut off and who continued them. For Complex also the open round.
  - `pr-stage.jsonl`: the PR's check beside the Run tab and Paseo, every 3 to 4 s through the PR stage (point 6).
  - `code-checks.txt`: commits, changed files and branches at each stage change (point 3).
  - `pr.json`: what GitHub said of the finished PR. Only for Complex.

The evidence is trimmed: what agents said, the commands they ran and what those printed are left out, because that named
people and the machine. `<worktree>` stands for the folder of the worktree. Not saved raw at the time, and only told in
`steps.jsonl`: the closing references of the Simple PR, and for both runs the workspaces, worktrees and Git status at the
end (point 7). Whether a transcript names another model or a subagent of Claude's own is in `numbers.json`.
