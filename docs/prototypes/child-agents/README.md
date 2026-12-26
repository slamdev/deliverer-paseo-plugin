# PROTOTYPE: child agents on instruction alone

Throwaway. Answers [Child agents on instruction alone](https://github.com/slamdev/deliverer-paseo-plugin/issues/54). The
verdict is in that ticket; this folder is what was run. Paseo 0.22.4, Claude Code 2.1.358, `implement-spec` at
[`688f28b`](https://github.com/mattpocock/skills/tree/688f28b1fffc493a91d0d92f4a41ec1a8a853194), permission mode `auto`.

## Runs

A made-up repo, a spec, three tickets as local files, the third blocked by the other two. `results/` has the tree of
agents of each run and every workspace and agent it created.

| Result                         | Stage agent | Prompt                                      | Outcome                                                                                  |
| ------------------------------ | ----------- | ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `1`                            | Sonnet 5.6  | `suffix-1.md`                               | spec implemented, all children are Paseo agents                                          |
| `haiku`                        | Haiku 5.5   | `suffix-1.md`                               | same; gave its children Sonnet, unasked, and the review to one child with two of its own |
| `opus`                         | Opus 5.6    | `suffix-1.md`                               | same                                                                                     |
| `control`                      | Sonnet 5.6  | `suffix-0-control.md`, no rule on subagents | spec implemented, all 8 children are Claude's own subagents                              |
| `s2`, `visible`                | Sonnet 5.6  | `suffix-2.md`, with a rule on questions     | as `1`                                                                                   |
| `hidden`                       | Sonnet 5.6  | `suffix-3-hidden.md`, hidden workspaces     | as `1`                                                                                   |
| `nested`                       | Sonnet 5.6  | `nested.md`                                 | a child runs `code-review` with two children of its own                                  |
| `asking-sonnet`, `asking-opus` |             | `asking.md`                                 | two children ask the human, one in prose, one with a form                                |
| `rule-sonnet`, `rule-haiku`    |             | `asking-with-rule.md`                       | the same with the rule on questions                                                      |

`plugin/` logs what the create and open hooks see, switches Claude's own subagent tool off, and changes a child's model.

## Again

```sh
npm ci && node dev/paseo.ts up --with claude
docs/prototypes/child-agents/run.sh <new dir> docs/prototypes/child-agents/suffix-2.md claude-sonnet-5-6 <folder with a folder per skill>
node docs/prototypes/child-agents/analyze.mjs .paseo-dev/default <stage agent id>
node dev/paseo.ts down
```
