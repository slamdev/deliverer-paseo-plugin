# Prototype: how an agent's questions reach the human

Throwaway, for the ticket [How an agent's questions reach the human](https://github.com/slamdev/deliverer-paseo-plugin/issues/52),
which holds the decision. Never merged. Ran on Paseo 0.22.4 in headless Chrome, with the fake agent and made-up work.

## Try it

```sh
npm ci
node dev/paseo.ts up --with fake
node dev/prototype-seed.ts
```

Open the workspace "Export orders as CSV", search for "Questions prototype" and open it. The bar at the bottom switches
the variants. **B was chosen.**

| Variant            | Wide                                   | Phone width                                                        |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------ |
| A, in the chat     | [picture](asking-questions/wide-A.png) | [all three, A to C](asking-questions/variants-phone.png)           |
| B, one at a time   | [picture](asking-questions/wide-B.png) | [answering, review, next round](asking-questions/chosen-phone.png) |
| C, a question list | [picture](asking-questions/wide-C.png) |                                                                    |

The code is in `shared/`, `server/` and `client/prototype-ask`. The tool's text for the agent is in the server part.

## What a real Claude did

Once each, with the current `grilling` text as prompt, in a sample repository. The addition to the prompt was:

> How you talk to the human here differs from the text above. Ask with the `deliverer_ask` tool instead of the ❓/➡️
> format, one call per round, each question with your recommended answer. It replaces writing questions in the chat and
> any other question tool. After the call, end your turn.

| Case                                                                                                | Model                      | What happened                                                                                                              |
| --------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| With the addition                                                                                   | Opus 5.6, Haiku 5.5        | One call with the whole round, explanations inside the questions, one closing sentence, turn ended                         |
| Tool offered, without the addition                                                                  | Opus 5.6                   | Asked in prose, in the skill's format                                                                                      |
| The same agent, reminded once                                                                       | Opus 5.6                   | Asked the same questions with the tool                                                                                     |
| Told to use Claude's own question tool, which the plugin declined with a pointer to `deliverer_ask` | Haiku 5.5                  | Asked with `deliverer_ask`                                                                                                 |
| Human asks back in the chat                                                                         | Opus 5.6                   | Answered, left the three questions open and said so                                                                        |
| Human accepts all recommendations in the chat                                                       | Opus 5.6                   | Asked the next round, which replaced the open one                                                                          |
| Answers from the form                                                                               | Opus 5.6                   | Went on to the next round                                                                                                  |
| A child agent asks                                                                                  | Haiku 5.5, parent Opus 5.6 | Paseo told the parent "finished"; the parent said that the child waits, and checked the result after the second "finished" |
| Permission mode "Always Ask"                                                                        | Haiku 5.5                  | Paseo asked before the tool call. In "auto" it did not                                                                     |

## Not tried

- the phone app, a notification arriving on a device, and a tap on it
- the reminder sent by the plugin: it was sent by hand
- a real Claude after a partly answered round or a changed answer
- a parent that was not told that its child would ask
