# Editing an agent text

Each agent text is one Markdown file in `agent-texts/`: the handoff suffixes in `stages/`, what several of them share in
`shared/`, messages in `messages/`, and the descriptions of the agent tools in `tools/`. The code fills one in with
`agentText("messages/reminder", values)`, by its path without `.md`. A stage in `server/stages` names its file as `text`
and gives its `values`. What the shared blocks need for every stage, such as the text for Retry, `handoffSuffix` adds.

**The wording is all in the file.** The code passes data and flags. Where two agents need different words, a condition
chooses between them.

**Don't smooth a sentence in passing.** The wording is settled, because a handoff suffix overrules sentences of its skill
word for word. Change it only on purpose.

A change of wording needs a run with a real Claude:
[which one](verifying-changes.md#which-run-a-change-needs) depends on the stage.

## The stored prompts

After a change in `stages/` or `shared/`, write the stored prompts in `tests/server/prompts` anew and commit them with it:

```sh
npx vitest run --project server -t "stored prompt" -u
```

They are the first prompts of made-up runs, without the skill's text. Never edit one by hand. What none of these runs
meets, such as the text for Retry or one side of a condition, is in none of them, so an empty diff doesn't mean that no
agent gets the change. Some tests also hold words of these files, above all of `run.md` and `retry.md`, and are changed by
hand.

## The frontmatter

It says what the text alone doesn't, and never reaches an agent:

```markdown
---
sent: First prompt of the Tickets agent, after the skill `to-tickets`
includes:
  plan: This stage only plans and writes no code
values:
  spec: Web address or file path of the spec
  # "Every", because agents stopped after the first page of comments.
  hasComments: Whether anyone commented on the spec
---

{{> plan}}

The spec is {{spec}}.{{#hasComments}} Read every comment.{{/hasComments}}
```

- **`sent`**: who gets the text, and when.
- **`includes` and `values`**: a description of every name that this file writes, conditions, lists and the fields of list
  items too. What an included block uses is described in that block alone. A name has the same description, word for word,
  in every file.
- **`usedIn`**, only in a shared block: a list of the files that include it, such as `stages/tickets` or `shared/run`.
- **A YAML comment** gives the reason for a wording that looks odd.

`npx vitest run --project unit agent-text-faults` checks all this against the text, and names the file and the name that
don't fit. Put a description with ` #` in it in quotation marks: YAML silently drops the rest as a comment.

## The Mustache in use

- **`{{spec}}`** is a value. It goes in literally, without escaping.
- **`{{#spec}}…{{/spec}}`** is for when there is one, and **`{{^spec}}…{{/spec}}`** for when there is none.
- **`{{#tickets}}…{{/tickets}}`** with a list repeats for each item, whose fields are names inside it, such as `{{title}}`.
- **`{{> plan}}`** includes `shared/plan.md`. It stands on a line of its own, and its indentation goes to every line of the
  block. In the middle of a line, the block's last line break would come along. So a text that goes on in the same line
  is one shared block, with a condition.

A tag for a condition or a list that is alone on its line leaves no line behind.

## What surprises

- **A paragraph stays on one line**, however long, because a line break reaches the agent.
- **The formatter changes what agents read.** It puts a blank line before a list and between some steps, and renumbers a
  list that skips a number. Look at the diff after `npm run format`.
- **Of the blank lines around a conditional paragraph, one belongs inside the condition**, or both stay when it doesn't
  hold. At a file's end that is the one before the paragraph, because only one line break is cut off there: `{{#spec}}`
  stands straight under the text before, then comes the blank line.
- **An empty text, `0`, `null` and an empty list all count as "no"** in a condition.
- **A missing value is `null`.** `false` is for conditions: as a value it prints "false".
- **A field that a list item lacks is looked up outside the list**, so it must not share its name with a value there.
- **A name that the code doesn't pass throws only where that part of the text is filled in.** Neither the types nor the
  check of the frontmatter notice, so a new condition needs a server test for each side. A value that the code still
  passes after its last use goes unnoticed too.
- **All words in quotation marks in a handoff suffix are taken for a quote from the stage's skill**, by
  `tests/unit/skills.test.ts`, which fails when the skill doesn't have them. Words of your own go into its lists.
- **After a file is added, `npm run bundle-agent-texts` comes before a lone `tsc -b`**, which knows the names only from
  the packed file. `npm run check`, a test run and the throwaway Paseo pack the folder themselves.
