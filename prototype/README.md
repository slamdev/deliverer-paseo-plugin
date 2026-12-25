# Prototype: a stage skill's text as first prompt

Throwaway, for [Skill text as first prompt](https://github.com/slamdev/deliverer-paseo-plugin/issues/53). Never merged.

- `server/stage.ts`: the two tools, `deliverer_skill` and `deliverer_report`.
- `prototype/run.ts`: builds the first prompt, runs a stage with a real Claude and plays the human with fixed answers.
- `prototype/background.sh`: what Paseo reports while a background subagent works after its parent's turn.
- `prototype/project/`: the made-up project.
- `prototype/results/<skill>-<delivery>-<model>-<mode>-<n>/`: the prompt, a shortened transcript, and what changed.

Deliveries: `native` is the installed skill, `tool` and `paths` are the skill's text with nested skills from a plugin tool or from a
list of files, and `none` is the text without any word on nested skills.

To run: `node dev/paseo.ts --instance text up --with claude`, the same for `native`, then copy the folder `skills` of
mattpocock/skills (tried at `688f28b`) to `.paseo-dev/<instance>/paseo/skills-checkout/`, and for `native` also each skill to
`.paseo-dev/native/home/.claude/skills/`.
