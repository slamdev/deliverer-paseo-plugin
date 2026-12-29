# Editing an agent text

Each file in `agent-texts/` is one agent text, or in `shared/` a block that several of them include. `agentText` fills
it in. For a handoff suffix, a stage in `server/stages` gives its own `values`, and `handoffSuffix` adds what the shared
blocks need under every stage.

- **The wording is all in the file.** The code passes only data and flags. Where two agents need different words, a
  condition in the text chooses between them.
- **The wording is settled.** Change the sentences your task is about and leave the rest word for word, also where one
  reads clumsily: much of it overrules a sentence of a skill, or repairs something an agent once got wrong.

## After an edit

1. **`npm run format`, then read the diff of the text.** The formatter changes what agents read: it puts a blank line
   before a list and between some steps, and renumbers a list that skips a number.
2. **`npx vitest run --project unit agent-text-faults skills`** until it passes. It checks the frontmatter and the
   quotes, both described below.
3. **[The stored prompts](#the-stored-prompts)**, after a change in `stages/` or `shared/`.
4. **The tests that hold words of these files**, above all of `run.md` and `retry.md`, some of them in `tests/e2e`.
   `npm run check` finds them; change them by hand.
5. **A run with a real Claude**, for every change of wording.
   [Which one](whole-runs.md#which-run-a-change-needs) depends on the text.

## The stored prompts

`tests/server/prompts` holds the first prompts of made-up runs, without the skill's text. They are generated, so write
them anew, read their diff, and commit them with the text:

```sh
npx vitest run --project server -t "stored prompt" -u
```

An empty diff doesn't mean that no agent gets the change: the text for Retry, and the side of a condition that none of
these runs meets, are in none of them.

## The frontmatter

It is for whoever edits the text, and never reaches an agent. The faults test names whatever is missing, left over or
described differently in two files. What it can't tell you:

- **`sent`** says who gets the text, and when.
- **What an included block uses** is described in that block alone.
- **A YAML comment** gives the reason for a wording that looks odd. Write one when you add such a wording.
- **A description with ` #` in it needs quotation marks.** YAML silently drops the rest as a comment.

## Quotes from the skill

A handoff suffix overrules a sentence of its stage's skill by quoting it, and `tests/unit/skills.test.ts` fails when the
skill's `SKILL.md` doesn't have those words.

- **All words in straight quotation marks count as a quote**, in code too, and in the shared blocks a suffix includes.
  Words of your own go into `OWN_WORDS` in that test, or into `OWN_WORDS_OF` for a single stage.
- **`[...]`** stands for words left out of a quote.
- **A quote with quotation marks of its own** is only read right when it is bold, as `**"…"**`.

## Values and conditions

The texts are Mustache, with these differences and traps:

- **A value goes in literally**, without escaping.
- **A name that the code doesn't pass throws, but only where that part of the text is filled in.** Neither the types nor
  the faults test notice, so a new condition needs a server test for each side.
- **A value that the code still passes after its last use goes unnoticed.** Remove it from the code yourself.
- **What is missing on purpose is `null`.** `false` is for conditions: as a value it prints "false".
- **An empty text, `0`, `null` and an empty list all count as "no"** in a condition.
- **A field that a list item lacks is looked up outside the list**, so give it a name that no value there has.
- **After a file is added or renamed, `npm run bundle` comes before a lone `tsc -b`**, which knows the names only from
  the packed file. `npm run check`, a test run and the throwaway Paseo pack the folder themselves.

## Line breaks

Every line break reaches the agent.

- **A paragraph stays on one line**, however long.
- **An include stands on a line of its own.** Its indentation then goes to every line of the block. In the middle of a
  line, the block's last line break would come along, so a text that goes on in the same line is one shared block, with
  a condition.
- **A conditional paragraph takes the blank line before it into the condition.** Outside, that line stays behind when
  the condition doesn't hold:

  ```markdown
  Text before.
  {{#spec}}

  Read {{spec}} in full.
  {{/spec}}

  Text after.
  ```
