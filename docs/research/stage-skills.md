# What the stage skills ask for

Research for [What the stage skills ask for](https://github.com/slamdev/deliverer-paseo-plugin/issues/50), serving
[the briefing](https://github.com/slamdev/deliverer-paseo-plugin/issues/1).

**Read:** [mattpocock/skills at `688f28b`](https://github.com/mattpocock/skills/tree/688f28b1fffc493a91d0d92f4a41ec1a8a853194)
(2026-12-23), the head of `main` on 2026-12-26. Every `L` link points at that commit. Read only: no skill was run, so this says
what the text asks for, not what an agent does with it.

**Answer.** The stage skills lean on five things that a bare prompt does not supply:

1. **A Skill tool that finds seven more skills**, with eight reference files beside them.
2. **Subagents with a fresh context window**, in Refine, Chart, Work the map and Implement.
3. **A tracker doc** that was "provided". Five of the skills tell the human to run a setup command if it was not.
4. **A human who answers in chat.** All questions are prose. No skill names a question tool.
5. **A conversation to work from.** `to-spec` turns "the current conversation" into a spec and never says to fetch one.

Three rows of the briefing's stage table do not match the text: Chart can end without a map, Implement can ask questions
and can open and finish the PR itself, and `pr` neither opens a PR nor marks it ready. The rule for when a map is complete
does not match either. The PR part was already so in 1.3.1.

## Which skills call which

| Skill | Calls | Wording | A model may start it |
|---|---|---|---|
| `grill-with-docs` | `grilling`, `domain-modeling` | "Call the Skill tool twice, for "grilling" and "domain-modeling"." [grill-with-docs L7][gwd7] | no [grill-with-docs L4][gwd4] |
| `wayfinder` | `grilling`, `domain-modeling` | the same sentence, for the destination [wayfinder L111][wf111], for grilling tickets [wayfinder L79][wf79] and "If in doubt" [wayfinder L124][wf124] | no [wayfinder L4][wf4] |
| | `prototype` | "Call the Skill tool with "prototype"." [wayfinder L78][wf78] | |
| | `research` | only through a subagent "that calls the Skill tool with "research"" [wayfinder L77][wf77], [wayfinder L115][wf115] | |
| | anything | "call the Skill tool for whichever skills the `## Notes` block names" [wayfinder L124][wf124] | |
| `to-spec` | nothing | | no [to-spec L4][ts4] |
| `to-tickets` | nothing | | no [to-tickets L4][tt4] |
| `implement-spec` | `tdd` | each implementer "calls the Skill tool with `tdd` to build the ticket" [implement-spec L31][is31] | no [implement-spec L4][is4] |
| | `code-review` | the stage agent itself: "call the Skill tool with `code-review` on the integration branch" [implement-spec L38][is38] | |
| `pr` | nothing | | **yes**: "Use when writing a PR body." [pr L3][pr3] |
| `tdd` | `codebase-design` | "call the Skill tool with "codebase-design" for the vocabulary", when an interface is in question [tdd L26][tdd26] | yes |
| `grilling`, `domain-modeling`, `prototype`, `research`, `code-review`, `codebase-design` | nothing | | yes |

- "May start" is the absence of `disable-model-invocation: true`. Upstream's rule is that a user-invoked skill is "reachable
  **only by the human typing its name**" and no other skill can call it [invocation L5][inv5], [invocation L8][inv8].
- The calls reach seven other skills, and a model may start each: `grilling`, `domain-modeling`, `prototype`,
  `research`, `tdd`, `code-review` and `codebase-design`. The briefing's list of chained skills misses
  `codebase-design`, and `pr` is the one stage skill that is not user-invoked only.
- The list is not closed. A map's Notes can name any skill, also one outside the checkout [wayfinder L124][wf124].
- `implement-spec` never names `pr`, but it does write a PR body [implement-spec L40][is40], which is what `pr`'s description triggers on.
  Whether that happens depends on `pr` being listed to the agent.
- The wording is a deliberate convention: one skill per call, by name, never by path. "Naming the tool is what gets it
  fired" [invocation L16][inv16], [invocation L20][inv20]. It uses straight quotes in some places and backticks in others.
- `tdd` also mentions `code-review`, as a pointer and not as a call [tdd L39][tdd39].
- `setup-matt-pocock-skills` is named for the human only: "tell the user to run `/setup-matt-pocock-skills`" in
  `wayfinder` [wayfinder L25][wf25], `to-spec` [to-spec L9][ts9], `to-tickets` [to-tickets L11][tt11], `implement-spec` [implement-spec L9][is9] and `code-review`
  [code-review L13][cr13].

## Files linked by relative path

The six stage skills link to no file. All the links are in the skills they lead to:

| Skill | Files | Read when |
|---|---|---|
| `domain-modeling` | `GLOSSARY-FORMAT.md` [domain-modeling L66][dm66], `ADR-FORMAT.md` [domain-modeling L78][dm78] | a term is resolved; an ADR is written |
| `prototype` | `LOGIC.md` [prototype L14][pt14], `UI.md` [prototype L15][pt15] | always one of the two; since 1.3.1 their summaries are gone from `SKILL.md`, so it does not work without them |
| `tdd` | `tests.md`, `mocking.md` [tdd L16][tdd16] | as reference |
| `codebase-design` | `DEEPENING.md` [codebase-design L113][cd113], `DESIGN-IT-TWICE.md` [codebase-design L114][cd114] | on demand; the second spawns subagents |

- These files link to each other and back to `SKILL.md`, for example [LOGIC.md L58][ptl58] and [DESIGN-IT-TWICE.md L14][dit14].
- `pr` has a `CREDITS.md` beside it that its text does not link.
- **Seen, not looked up in docs:** when Claude Code loaded a skill natively during this research, the text it got started
  with "Base directory for this skill:" and an absolute path, and had no frontmatter. That line is what makes a
  relative link resolvable. Text pasted as a prompt has neither property unless the plugin adds the path and
  removes the frontmatter.

Whatever serves the skills must cover 7 `SKILL.md` files and 8 reference files, and an eighth `SKILL.md` if `pr`
is to be available outside its own stage.

## Where a subagent is expected

| Where | What it is told | Conditions |
|---|---|---|
| `grilling`: Refine, Chart, Map ticket | "dispatch a sub-agent with a fresh context window to find it", for a fact from the environment [grilling L28][gr28] | the round waits for it: a decision joins the frontier only when its prerequisites are settled [grilling L8][gr8] |
| `wayfinder`, Chart | per research ticket: call `research`, resolve the ticket, capture findings on a `research/<name>` branch, push it, open no PR [wayfinder L115][wf115] | "in parallel" |
| `wayfinder`, research ticket | "Resolved by a subagent that calls the Skill tool with "research"" [wayfinder L77][wf77] | |
| `research` | "Spin up a **background agent** to do the research": primary sources, one cited Markdown file, saved where the repo keeps such notes [research L6][rs6], [research L10][rs10] | a subagent that calls it is told to start another one |
| `implement-spec`, exploration | optional; saves notes "in a directory outside the repo, accessible by all future subagents" [implement-spec L25][is25] | must be able to save files |
| `implement-spec`, implementer | one per ticket, "each in its own worktree on its own branch"; checks that it is based on the integration branch "and resets onto it if not", calls `tdd`, merges the integration tip into its own branch [implement-spec L29][is29] | "in the background where possible" [implement-spec L19][is19] |
| `implement-spec`, merger | merges a finished implementer's work [implement-spec L34][is34] | one per finished implementer |
| `implement-spec`, fixer | "Fix all issues raised by the code review in a single fresh **implementer subagent**" [implement-spec L38][is38] | |
| `code-review` | two at once: Standards gets the diff commands, the standards files and the smell list pasted in full; Spec gets the diff commands and the spec [code-review L62][cr62], [code-review L68][cr68] | "in the foreground, and aggregate the reports they return" [code-review L60][cr60] |
| `codebase-design`, design it twice | three or more at once, each a different interface [DESIGN-IT-TWICE.md L21][dit21] | only if someone explores alternatives |

- A fresh context window is asked for with every kind of subagent, meant against harnesses that fork the conversation
  ([changelog 1.3.2][cl]).
- `implement-spec` leaves the stage agent no hands-on work: "Delegate all hands-on work, including debugging, to subagents"
  [implement-spec L15][is15]. Prompts are to be pointers, not copies [implement-spec L17][is17].
- **The code review's two agents are children of the stage agent**, because the stage agent calls `code-review` itself. By the
  text, children of children appear in two places: a research subagent that follows `research`, and an implementer that
  goes from `tdd` to design-it-twice.
- Upstream refuses to limit nesting in the skills: "The harness should be responsible for stopping infinite subagent
  loops, not skills." [subagent-recursion L7][oos-rec7]

## Where it stops for the human

Every question is prose in the chat. Upstream has declined to use a question tool, and names the user's own `CLAUDE.md` or
`AGENTS.md` as the place to ask for one [native-question-tool L3][oos-q3], [native-question-tool L11][oos-q11].

| Skill | Stop | Form |
|---|---|---|
| `grilling` | each round, until the frontier is empty | numbered `❓ **Q1** - **<title>**` with `➡️ <recommended answer>`, worded so that "yes" accepts it [grilling L10][gr10], [grilling L24][gr24] |
| | the end | "Do not act on it until the user confirms you have reached a shared understanding." [grilling L30][gr30] |
| `domain-modeling` | conflicts in terms or with the code; whether to write an ADR | in the conversation [domain-modeling L46][dm46], [domain-modeling L62][dm62], [domain-modeling L72][dm72] |
| `wayfinder`, Chart | no fog found | "Stop and ask the user how they'd like to proceed." [wayfinder L112][wf112] |
| `wayfinder`, ticket | grilling and prototype tickets always; a task ticket when the agent cannot do it alone, as "a precise checklist" [wayfinder L75][wf75], [wayfinder L80][wf80] | conversation |
| | no frontier ticket left | "ask the user how to turn **Not yet specified** into tickets" [wayfinder L123][wf123] |
| `prototype` | which branch, "if the user is around"; then handing it over | a file or a URL to try [prototype L12][pt12], [LOGIC.md L54][ptl54], [UI.md L96][ptu96] |
| `to-spec` | the seams, before writing | "Check with the user that these seams match their expectations." [to-spec L17][ts17] |
| `to-tickets` | the breakdown, before publishing | a numbered list and three questions; "Iterate until the user approves the breakdown." [to-tickets L50][tt50], [to-tickets L56][tt56] |
| `implement-spec` | none of its own | see the contradictions for `tdd` and `code-review` |
| `pr` | none | |
| five skills | no tracker doc provided | "tell the user to run `/setup-matt-pocock-skills`"; only `wayfinder` names a fallback, the local Markdown tracker [wayfinder L25][wf25] |

## What it leaves behind, and what it says at the end

| Skill | Leaves | Says when done |
|---|---|---|
| `grill-with-docs` | `GLOSSARY.md` and ADR files, written as they come up [domain-modeling L66][dm66]. **No issue, no summary, no commit.** | nothing prescribed |
| `wayfinder`, Chart | the map issue, its tickets, blocking edges, pushed `research/<name>` branches [wayfinder L113][wf113] | "Stop: charting is one session's work" [wayfinder L116][wf116] |
| `wayfinder`, ticket | assignment as the claim, a resolution comment, a closed ticket, a line on the map, new tickets [wayfinder L123][wf123], [wayfinder L125][wf125]; it may also "update or delete" other tickets [wayfinder L126][wf126] | nothing prescribed |
| `research` | one Markdown file | "say where", if the repo has no convention [research L12][rs12] |
| `prototype` | code on "a throwaway branch, out of main" with a pointer on the issue, **and** the validated decision folded "into the real code" [prototype L26][pt26] | nothing prescribed |
| `to-spec` | one issue labelled `ready-for-agent` [to-spec L19][ts19] | nothing prescribed |
| `to-tickets` | one issue per ticket, labelled `ready-for-agent`, a sub-issue of the source issue; the parent stays untouched [to-tickets L63][tt63], [to-tickets L67][tt67] | nothing prescribed |
| `implement-spec` | with a PR: a ready PR with a new body, closing references and the review reports as comments. Without: tickets resolved and an integration branch [implement-spec L40][is40]. In both cases it cleans up the worktrees [implement-spec L42][is42] | without a PR: "report the integration branch" |
| `code-review` | the two reports, in chat | "a one-line summary" [code-review L80][cr80] |
| `pr` | the text of a PR body | nothing prescribed |

- No stage skill has a closing message that reliably carries the artifact's reference.
- When files are committed is left to the user on purpose [doc-landing-flow L3][oos-doc3].
- `to-tickets` follows publishing with "Work the **frontier**: any ticket whose blockers are all done." [to-tickets L65][tt65] An agent
  could read that as an order to start implementing. Its docs page says that it "stops at the artifact" [docs/to-tickets L80][dtt80].

## What contradicts the briefing

Quotes in the left column are from the briefing.

| Briefing | Skill | Bears on |
|---|---|---|
| Chart hands on "map issue and its first tickets" | "**If this surfaces no fog** [...] you don't need a map. Stop and ask the user how they'd like to proceed." [wayfinder L112][wf112] | [#57], [#60] |
| "The map is complete when an agent reports no open tickets and none are being worked." | "if none remain, ask the user how to turn **Not yet specified** into tickets: the map isn't done until it's empty." [wayfinder L123][wf123] | [#57] |
| "The plugin works research tickets, not the skill's own subagents." | "**Fire the research subagents.**" [wayfinder L115][wf115]; "Resolved by a subagent that calls the Skill tool with "research"" [wayfinder L77][wf77]; "Spin up a **background agent**" [research L6][rs6] | [#60], [#63] |
| One ticket agent per ticket | "**never resolve more than one ticket per session**, with the exception of research tickets" [wayfinder L105][wf105] | [#57] |
| Spec: a fresh agent that "sees nothing else" than the briefing or map | "This skill takes the current conversation context [...] Do NOT interview the user; just synthesize what you already know." [to-spec L7][ts7] Unlike `to-tickets` [to-tickets L17][tt17], it does not say to fetch a reference | [#53], [#60] |
| Implement stops for the human: "none expected" | `tdd`: "write down the seams under test and confirm them with the user. No test is written at an unconfirmed seam." [tdd L22][tdd22] `code-review`: "If they didn't specify one, ask for it." [code-review L19][cr19] and "ask the user where the spec is" [code-review L32][cr32]. `implement-spec` passes neither | [#60], [#61] |
| "The workspace's branch is the integration branch." | "Create the integration branch." [implement-spec L27][is27] | [#60] |
| Implement hands on "workspace branch, tickets implemented and closed" | "open a draft PR after the first merge in step 5 [...] marked as closing the spec and tickets" [implement-spec L27][is27]. Tickets then close when the PR merges, after the run. Without a PR, "resolve each ticket" [implement-spec L40][is40] does not mention the spec | [#56] |
| PR is its own stage, after Implement | "If a draft PR exists, rewrite its body (keeping the closing references), comment the code review's reports on it and mark it ready for review." [implement-spec L40][is40] | [#56] |
| `pr` hands on a "ready-for-review PR/MR" | "Use this template for writing the PR body" [pr L12][pr12]. Its docs: "It does not push a branch, open the PR, or decide what goes into it." [docs/pr L3][dpr3] | [#56], [#60] |
| "The stage skills are user-invoked only." | True of the five it lists, not of `pr` [pr L3][pr3] | [#53] |

Additions rather than contradictions, where the skill is silent and only the suffix can carry it:

- publishing the briefing issue at the end of Refine
- committing glossary and ADR files
- reporting an artifact

Rules for child agents:

- **"Every child under Implement uses the Implementer settings row"** covers four roles in the text: explorer,
  implementer, merger and reviewer.
- **"Fresh context window"** agrees with a new Paseo child agent.
- **The reviewers are wanted in the foreground**, with their reports returned to the caller [code-review L60][cr60]. Whether a Paseo
  child agent can do that was not checked here; [#54] tries it.
- **Cleaning up child workspaces**, an open question in the briefing, is already asked of the stage agent: "Clean up all
  **implementer subagent** worktrees." [implement-spec L42][is42]

Upstream's own advice differs too, outside the stage skills' text:

- `ask-matt` wants grilling, spec and tickets "in **one unbroken context window**" [ask-matt L38][am38], and the docs of `to-tickets`
  repeat it for the last two, because a large spec may not come back whole from a tracker [docs/to-tickets L74][dtt74], [docs/to-tickets L99][dtt99]. For a
  map it does send the cleared map to `to-spec` [ask-matt L54][am54].
- The docs of `grill-with-docs` report an unfixed bug: inside "another orchestration layer", "the file-writing half silently
  does not happen, while the interview still runs" [docs/grill-with-docs L49][dgwd49]. That is the plugin's situation, so [#53] should look for
  it.
- The docs of `implement-spec` say blocked tickets may never start on GitHub, because the count drops when a blocker
  closes and tickets close with the PR [docs/implement-spec L60][dis60].

### Which case applies to the PR

`implement-spec` opens a PR "If the issue tracker closes work through PRs, or the user asks for one" [implement-spec L27][is27]. None of the
three tracker templates says whether it does. GitHub's and GitLab's describe closing with a CLI command [issue-tracker-github L15][ghi15],
[issue-tracker-gitlab L12][gli12], the local one only a `Status:` line [issue-tracker-local L10][loc10]. So unless a repo's doc adds it, the agent decides. The options for [#56]:

- the suffix says that no PR is wanted, and the tickets are resolved in Implement
- the suffix asks for one, and Implement also finishes it
- the suffix leaves it open, and the PR stage has to cope with both

## Two agents in one worktree

The briefing accepts that parallel ticket agents' file writes can collide. The text asks for more than file writes:
`wayfinder` captures research on a `research/<name>` branch [wayfinder L115][wf115] and `prototype` commits to a throwaway branch
[prototype L26][pt26]. Done with a plain checkout in a shared worktree, that moves the branch under every other agent there. Only the
Chart step names the research branch and forbids a PR, so a ticket agent that works a research ticket only has
`research`'s "Save it where the repo already keeps such notes" [research L12][rs12] and is not told to push.

Also, "fold any validated decision into the real code" [prototype L26][pt26] has a prototype ticket change code on the workspace's
branch, while `wayfinder` wants "decisions, not deliverables" [wayfinder L13][wf13].

## What changed since 1.3.1

[1.3.2][cl] came out on 2026-10-29. `main` is 123 commits after 1.3.1 and 72 after 1.3.2, with 52 unreleased changesets
([compare 1.3.1][c131], [compare 1.3.2][c132]). `grill-with-docs`, `to-spec` and `pr` are unchanged since 1.3.1.

| Skill | In 1.3.2 | On `main` only |
|---|---|---|
| `wayfinder` | no triage labels on maps and tickets, no placeholder references, resolve by the ticket's label, research branches get no PR ([8295b8e]); fresh context for subagents ([7739eae]) | not done until "Not yet specified" is empty ([61703f8]); research always blocks a grilling ticket ([58a9c78]); prototype rules left to `prototype` ([e007eb3]); pointers go under the "Decisions so far" heading ([8497ce4]) |
| `to-tickets` | tickets become sub-issues of the source; "Blocked by" left out when edges are native ([cffab50], [9e2abf8]) | parent named by title, section optional ([9223538], [255351f]) |
| `implement-spec` | fresh context for subagents ([7739eae]) | a fresh implementer per ticket ([a496f55]); all hands-on work delegated ([f72828b]); PR body rewritten ([bc50b96]); review reports commented on the PR ([58af1d7]) |
| `grilling` | "yes" accepts the recommendation ([95249b0]) | no questions while sub-agents explore ([72188b2]); done means every fact looked up ([1fffdf0]) |
| `code-review` | searches for standards files, sub-agents in the foreground ([3da8c01]) | reviews uncommitted work too ([793bb19]); no word limit ([665a2d0]) |
| `domain-modeling` | | what happens to an outdated ADR ([8755a4c]); generic nouns are qualified ([9ea1c1c]) |
| `prototype` | | branch summaries removed ([328fd0e]) |
| `tdd` | a note per proposed seam ([3f59913]) | mock drift ([5bcbaba]) |
| `research`, `codebase-design` | fresh context for subagents ([7739eae]) | |

**The draft PR is not new.** 1.3.1, which the briefing was written from, already opened it and marked it ready
([1.3.1 L25 and L38][is131]). New are the rewritten body and the review comments. The seam confirmation in `tdd`, the "no fog"
stop and the research subagents were there too.

## How often names and structure change

| Stage skill | Names so far | Commits | Structure |
|---|---|---|---|
| `grill-with-docs` | `domain-model` (04-17) → `grill-with-docs` ([04-28][fb847c6]) | 14 | reduced to one sentence when `grilling` and `domain-modeling` were split out ([06-12][221ffca]); that sentence reworded in 1.3.0 |
| `wayfinder` | `decision-mapping` (06-15) → `wayfinding` ([07-01][4027ea6]) → `wayfinder` ([07-01][01f0b7e]) | 65 | in and out of `in-progress/`; research subagents since 1.2.0 |
| `to-spec` | `write-a-prd` (02-03) → `to-prd` ([04-17][aaf3050]) → `to-spec` ([07-08][386d4ff]) | 23 | steps stable since 1.1.0 |
| `to-tickets` | `prd-to-issues` (02-20) → `to-issues` ([04-17][aaf3050]) → `to-tickets` ([07-08][386d4ff]) | 16 | the last step was a rewrite, not a rename; local tickets went from one `tickets.md` to a file each in 1.2.0 |
| `implement-spec` | no change since 08-21 | 11 | from `in-progress/` to `engineering/` ([09-24][24f41cc]) |
| `pr` | no change since 09-17 | 10 | twice between `in-progress/` and `engineering/` ([09-24][a7d038f]) |

Dates are 2026. Commits are those `git log --follow` finds for `SKILL.md`; for `to-tickets` they start at the rewrite.

- **Seven name changes for four of the six skills in about three months**, April to July, and none since 1.1.0
  (2026-07-08).
- **All six exist under today's names and paths only in 1.3.0, 1.3.1 and 1.3.2.** `implement-spec` and `pr` first shipped in
  1.3.0 (2026-09-29).
- **Meaning moves more often than names.** Files the skills read and write were renamed in 1.3.0 (`CONTEXT.md` to
  `GLOSSARY.md`), and so was the wording of calls ("Run a `/grilling` session" to "Call the Skill tool"). A check that
  each stage skill exists catches neither.
- **Releases are uneven:** 06-17, 07-08, 08-05, 08-06, 09-29, 10-04, 10-29, then nothing for two months. In between, `main`
  got 11 of the commits to stage skills listed here.
- `main` still calls itself 1.3.2 in its [plugin manifest][pj], so the version string does not identify what was read. A
  commit does.

What each choice for [#58] means, from this alone:

- **Latest release:** changes in batches that have a changelog. Today it lacks the rows in the right-hand column above,
  including the rule for when a map is done.
- **`main` at the start of a run:** has every fix, and the sentences a suffix refers to can change on any day.
- **A commit tried with the plugin:** suffix and text always fit, and upstream improvements then need a plugin release,
  which the briefing wanted to avoid.

A suffix that names a behaviour ("do not start research subagents") survives rewording better than one that names a step
number or quotes a sentence. All three choices need a way to notice changed text; comparing the 21 files (six
stage skills, seven called skills, eight reference files) against the last tried commit would do it.

## Not verified

- Whether an agent follows any of this. [#53] and [#54] try it.
- Whether the docs' reported bugs still happen. They are upstream's own account.
- How providers other than Claude Code present a skill's text and directory.
- Whether Paseo's child agents can be awaited in the foreground.

[cl]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/CHANGELOG.md
[pj]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.claude-plugin/plugin.json
[c131]: https://github.com/mattpocock/skills/compare/v1.3.1...688f28b1fffc493a91d0d92f4a41ec1a8a853194
[c132]: https://github.com/mattpocock/skills/compare/v1.3.2...688f28b1fffc493a91d0d92f4a41ec1a8a853194
[is131]: https://github.com/mattpocock/skills/blob/v1.3.1/skills/engineering/implement-spec/SKILL.md?plain=1#L25-L38
[am38]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/ask-matt/SKILL.md?plain=1#L38
[am54]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/ask-matt/SKILL.md?plain=1#L54
[cd113]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/codebase-design/SKILL.md?plain=1#L113
[cd114]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/codebase-design/SKILL.md?plain=1#L114
[cr13]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/code-review/SKILL.md?plain=1#L13
[cr19]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/code-review/SKILL.md?plain=1#L19
[cr32]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/code-review/SKILL.md?plain=1#L32
[cr60]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/code-review/SKILL.md?plain=1#L60
[cr62]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/code-review/SKILL.md?plain=1#L62
[cr68]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/code-review/SKILL.md?plain=1#L68
[cr80]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/code-review/SKILL.md?plain=1#L80
[dgwd49]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/docs/engineering/grill-with-docs.md?plain=1#L49
[dis60]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/docs/engineering/implement-spec.md?plain=1#L60
[dit14]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/codebase-design/DESIGN-IT-TWICE.md?plain=1#L14
[dit21]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/codebase-design/DESIGN-IT-TWICE.md?plain=1#L21
[dm46]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/domain-modeling/SKILL.md?plain=1#L46
[dm62]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/domain-modeling/SKILL.md?plain=1#L62
[dm66]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/domain-modeling/SKILL.md?plain=1#L66
[dm72]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/domain-modeling/SKILL.md?plain=1#L72
[dm78]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/domain-modeling/SKILL.md?plain=1#L78
[dpr3]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/docs/engineering/pr.md?plain=1#L3
[dtt74]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/docs/engineering/to-tickets.md?plain=1#L74
[dtt80]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/docs/engineering/to-tickets.md?plain=1#L80
[dtt99]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/docs/engineering/to-tickets.md?plain=1#L99
[ghi15]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/setup-matt-pocock-skills/issue-tracker-github.md?plain=1#L15
[gli12]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/setup-matt-pocock-skills/issue-tracker-gitlab.md?plain=1#L12
[gr10]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md?plain=1#L10
[gr24]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md?plain=1#L24
[gr28]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md?plain=1#L28
[gr30]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md?plain=1#L30
[gr8]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling/SKILL.md?plain=1#L8
[gwd4]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/grill-with-docs/SKILL.md?plain=1#L4
[gwd7]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/grill-with-docs/SKILL.md?plain=1#L7
[inv16]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.agents/invocation.md?plain=1#L16
[inv20]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.agents/invocation.md?plain=1#L20
[inv5]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.agents/invocation.md?plain=1#L5
[inv8]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.agents/invocation.md?plain=1#L8
[is15]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L15
[is17]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L17
[is19]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L19
[is25]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L25
[is27]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L27
[is29]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L29
[is31]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L31
[is34]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L34
[is38]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L38
[is4]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L4
[is40]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L40
[is42]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L42
[is9]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/implement-spec/SKILL.md?plain=1#L9
[loc10]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/setup-matt-pocock-skills/issue-tracker-local.md?plain=1#L10
[oos-doc3]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.out-of-scope/doc-landing-flow.md?plain=1#L3
[oos-q11]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.out-of-scope/native-question-tool.md?plain=1#L11
[oos-q3]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.out-of-scope/native-question-tool.md?plain=1#L3
[oos-rec7]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/.out-of-scope/subagent-recursion.md?plain=1#L7
[pr12]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/pr/SKILL.md?plain=1#L12
[pr3]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/pr/SKILL.md?plain=1#L3
[pt12]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/prototype/SKILL.md?plain=1#L12
[pt14]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/prototype/SKILL.md?plain=1#L14
[pt15]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/prototype/SKILL.md?plain=1#L15
[pt26]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/prototype/SKILL.md?plain=1#L26
[ptl54]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/prototype/LOGIC.md?plain=1#L54
[ptl58]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/prototype/LOGIC.md?plain=1#L58
[ptu96]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/prototype/UI.md?plain=1#L96
[rs10]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/research/SKILL.md?plain=1#L10
[rs12]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/research/SKILL.md?plain=1#L12
[rs6]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/research/SKILL.md?plain=1#L6
[tdd16]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/tdd/SKILL.md?plain=1#L16
[tdd22]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/tdd/SKILL.md?plain=1#L22
[tdd26]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/tdd/SKILL.md?plain=1#L26
[tdd39]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/tdd/SKILL.md?plain=1#L39
[ts17]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-spec/SKILL.md?plain=1#L17
[ts19]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-spec/SKILL.md?plain=1#L19
[ts4]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-spec/SKILL.md?plain=1#L4
[ts7]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-spec/SKILL.md?plain=1#L7
[ts9]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-spec/SKILL.md?plain=1#L9
[tt11]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-tickets/SKILL.md?plain=1#L11
[tt17]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-tickets/SKILL.md?plain=1#L17
[tt4]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-tickets/SKILL.md?plain=1#L4
[tt50]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-tickets/SKILL.md?plain=1#L50
[tt56]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-tickets/SKILL.md?plain=1#L56
[tt63]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-tickets/SKILL.md?plain=1#L63
[tt65]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-tickets/SKILL.md?plain=1#L65
[tt67]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/to-tickets/SKILL.md?plain=1#L67
[wf105]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L105
[wf111]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L111
[wf112]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L112
[wf113]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L113
[wf115]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L115
[wf116]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L116
[wf123]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L123
[wf124]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L124
[wf125]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L125
[wf126]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L126
[wf13]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L13
[wf25]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L25
[wf4]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L4
[wf75]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L75
[wf77]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L77
[wf78]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L78
[wf79]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L79
[wf80]: https://github.com/mattpocock/skills/blob/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/engineering/wayfinder/SKILL.md?plain=1#L80
[#53]: https://github.com/slamdev/deliverer-paseo-plugin/issues/53
[#54]: https://github.com/slamdev/deliverer-paseo-plugin/issues/54
[#56]: https://github.com/slamdev/deliverer-paseo-plugin/issues/56
[#57]: https://github.com/slamdev/deliverer-paseo-plugin/issues/57
[#58]: https://github.com/slamdev/deliverer-paseo-plugin/issues/58
[#60]: https://github.com/slamdev/deliverer-paseo-plugin/issues/60
[#61]: https://github.com/slamdev/deliverer-paseo-plugin/issues/61
[#63]: https://github.com/slamdev/deliverer-paseo-plugin/issues/63
[01f0b7e]: https://github.com/mattpocock/skills/commit/01f0b7e11ac48b40dda92a5497e8d8ada33d39c5
[1fffdf0]: https://github.com/mattpocock/skills/commit/1fffdf0c54d934d4cde43044cdf7477ec5284dfd
[221ffca]: https://github.com/mattpocock/skills/commit/221ffca96736afefdc08ca7cf0b3965e9ea83f41
[24f41cc]: https://github.com/mattpocock/skills/commit/24f41cc26d34ffd688e9105b43798a4b446e267d
[255351f]: https://github.com/mattpocock/skills/commit/255351f0a1d3a3a1b6fcf87200c1110f5e8c5777
[328fd0e]: https://github.com/mattpocock/skills/commit/328fd0e646d0e2dc2dc3ed9cbee6d88bf99be9c7
[386d4ff]: https://github.com/mattpocock/skills/commit/386d4ff719a7c420ad1454232d0436b01f1b8c17
[3da8c01]: https://github.com/mattpocock/skills/commit/3da8c01116264675eeefbd6e9d59c734de9095cc
[3f59913]: https://github.com/mattpocock/skills/commit/3f599139104dfceabc7754eeb91319802f85e042
[4027ea6]: https://github.com/mattpocock/skills/commit/4027ea6afdd329aefb6671ab9f2bc12482fb6d76
[58a9c78]: https://github.com/mattpocock/skills/commit/58a9c78923dc201690c7e39e61d7bde3f393cb5c
[58af1d7]: https://github.com/mattpocock/skills/commit/58af1d77d729302e277e034758973e42561a63f8
[5bcbaba]: https://github.com/mattpocock/skills/commit/5bcbabacf49c8158152a05ce361e0b5b846dd888
[61703f8]: https://github.com/mattpocock/skills/commit/61703f8f71d668e40369940cc95e0d758d02e67b
[665a2d0]: https://github.com/mattpocock/skills/commit/665a2d04a818b88e57e5f535f958794134857c25
[72188b2]: https://github.com/mattpocock/skills/commit/72188b29f453b07d5759c56e303e1542cb1cea92
[7739eae]: https://github.com/mattpocock/skills/commit/7739eaed7f8f3915437a8def198a6d0d7206dbc7
[793bb19]: https://github.com/mattpocock/skills/commit/793bb190af8077b579b3d0e1b6dcfc5f41c21f6f
[8295b8e]: https://github.com/mattpocock/skills/commit/8295b8e10d4cdb6cce772a56dda7b7c37075074d
[8497ce4]: https://github.com/mattpocock/skills/commit/8497ce434abe59d36dc159ef47d46b4f84912c4f
[8755a4c]: https://github.com/mattpocock/skills/commit/8755a4c96542ff9da36645553da16948ca9f77f1
[9223538]: https://github.com/mattpocock/skills/commit/9223538ac5d57e33b35e5a5198168c59b12f7fa4
[95249b0]: https://github.com/mattpocock/skills/commit/95249b0b49782349740fd9b8c6ce32b4e59e497a
[9e2abf8]: https://github.com/mattpocock/skills/commit/9e2abf8611a345efbf779aacb171cff015bcdeb6
[9ea1c1c]: https://github.com/mattpocock/skills/commit/9ea1c1c10c8cb59cb34d2f9f3c9f20199c144280
[a496f55]: https://github.com/mattpocock/skills/commit/a496f5513d4a4cf889bc48e189e579f4b0bdf6aa
[a7d038f]: https://github.com/mattpocock/skills/commit/a7d038f6bf7f01b516408e95e2fb56e0b338fa6f
[aaf3050]: https://github.com/mattpocock/skills/commit/aaf3050857a8d00c710c382c87a29b81341370aa
[bc50b96]: https://github.com/mattpocock/skills/commit/bc50b96f580a93cca116eb00f8ccba17e9c97ab4
[cffab50]: https://github.com/mattpocock/skills/commit/cffab50350e3d96688f63f890f4d7ca0e6007cfe
[e007eb3]: https://github.com/mattpocock/skills/commit/e007eb33b5fe650cfbadfac8568a49e453a6204a
[f72828b]: https://github.com/mattpocock/skills/commit/f72828b1963140a33111a18bb3c4c64ebac305bc
[fb847c6]: https://github.com/mattpocock/skills/commit/fb847c6aded783c1c4a67ec54bfc588fd44e91ab
