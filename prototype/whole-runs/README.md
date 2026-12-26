# Two whole runs with a real Claude, as recorded

The scripts that drove one Simple and one Complex run on 2026-12-26, and what they recorded. To learn from, never to
merge. The runs themselves are described in the comments of issue #97.

- `<route>/scripts/`: as they were run, from the root of a worktree with a running throwaway Paseo. Those of `complex/`
  are the newer ones. They are quick work: no tests, and names such as the workspace's are written into them.
- `<route>/steps.jsonl`: every step, what showed that it was done, and whether it needed judgement.
- `<route>/rounds.json`: every question round with its answers and the sheet's line.
- `<route>/numbers.json`: time, tokens and cost per agent.
- `for-the-next-run.md`: what the first run told the second.
