# PROTOTYPE: rules for child agents

Throwaway. Answers [Rules for child agents and their workspaces](https://github.com/slamdev/deliverer-paseo-plugin/issues/63),
which has the verdict. The rule itself is in `index.server.ts`. Paseo 0.22.4, permission mode `auto`.

- **Refusing a child with the wrong settings**: `agent.create.before` stores what was chosen in the agent's metadata,
  `agent.open.before` follows the parent labels up to a stage agent, compares, and throws. `stage.md` is the prompt of the
  stage agent (Sonnet 5.6), `hooks.txt` what the hooks saw. One child and one grandchild were refused and created again
  correctly.
- **A hidden workspace knows where it came from**: its `parentWorkspaceId` is the workspace of the agent that created it.
- **Archiving the run's workspace**, tried with a second stage agent on Haiku 5.5, left the hidden workspace, its worktree with an uncommitted file
  and its agent in place, without a warning.
