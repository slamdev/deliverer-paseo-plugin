# What Paseo offers a plugin for asking the human questions

Research for [#51](https://github.com/slamdev/deliverer-paseo-plugin/issues/51), on Paseo 0.22.4. It names options and
decides none. Paseo links go to the tag `v0.22.4`. **Ran** marks what was tried in a throwaway Paseo with the fake agent
and headless Chrome. **Read** marks what comes from code or docs alone.

## Short answer

- **A tool call can wait for the answer, but for 10 minutes at most.** For answers that take hours the turn has to end,
  and the answer arrives as a new prompt. Both ways can share one tool and one form.
- **A form works in three places, in the browser at desktop and phone width**: a row in the agent's timeline, the end of
  the chat (a chat footer item), and the plugin's own panel around an embedded chat. The first two also show inside an
  embedded chat. Paseo gives a plugin no question form, so the plugin draws its own.
- **An open question of the plugin's is no state Paseo knows.** Only a provider's own question sets "needs input". A turn
  that ended to ask looks finished, to the human and to a parent agent.
- **The plugin sees a provider's own question and can answer or decline it.** Claude's question tool can be switched off
  per agent.
- **Child agents can use the same tool.** If a child ends its turn to ask, its parent is told that it finished.

Ending the turn, with the form as a footer item or a timeline row, was the only way tried that has no time limit and
survives a restart.

## The candidates

### How the answer travels

|                               | Tool call waits                        | Turn ends, answer is a prompt                                 | Provider's own question                                    | Permission gate on the plugin's tool                  |
| ----------------------------- | -------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------- |
| Time to answer                | 10 minutes, then a tool error          | no limit                                                      | no limit found in Paseo                                    | no limit found in Paseo                               |
| Agent meanwhile               | running                                | idle                                                          | running, "needs input"                                     | running, "needs input"                                |
| In the chat                   | the turn goes on after the answer      | the turn ends; the answer is a user message and starts a turn | Paseo's own question card                                  | Paseo's Allow and Deny card, beside the plugin's form |
| Human's attention             | none from Paseo; the plugin can notify | "finished", as for any ended turn                             | "needs input" and a notification                           | "needs input" and a notification                      |
| Human types a message instead | cuts the call off (fake agent)         | an ordinary prompt; the form stays open                       | Claude: can decline the question ([claude/agent.ts L3505]) | the same                                              |
| Plugin reload                 | tool error at once, agent goes on      | the form stays                                                | not tried                                                  | not tried                                             |
| Paseo restart                 | the call is lost                       | nothing is lost                                               | the question is lost, without a trace                      | the question is lost, as far as read                  |
| Parent of a child that asks   | hears nothing                          | is told "finished"                                            | is told "needs permission" and invited to answer           | is told "needs permission"                            |
| Depends on the provider       | its own limit on tool calls            | no                                                            | yes: tool, form and off switch                             | yes: Claude only, as far as read                      |
| Evidence                      | ran                                    | ran                                                           | ran with a stand-in; Claude's read                         | read                                                  |

### Where the form is

|                           | Timeline row                                       | Chat footer item                                     | Plugin panel, beside an embedded chat       |
| ------------------------- | -------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------- |
| Position                  | where it was asked; scrolls away as the chat grows | always at the end of the chat                        | fixed, outside the chat                     |
| Shows in the agent's tab  | yes                                                | yes                                                  | no                                          |
| Shows in an embedded chat | yes                                                | yes                                                  | it is around it                             |
| After the answer          | the row can turn into a summary in place           | gone, unless the plugin draws something              | gone, unless the plugin draws something     |
| Room at phone width       | whole chat, scrolls with it                        | whole chat, scrolls with it                          | shares the screen with chat and message box |
| Data comes from           | the row, 64 KiB at most                            | anything the client can read, such as agent metadata | the same                                    |
| Evidence                  | ran, wide and phone width                          | ran, wide and phone width                            | ran, wide and phone width                   |

All three are documented for iOS and Android ([plugins.md L2959]). None was tried in the phone app.

## Waiting inside the tool call

- **The limit is fixed at 10 minutes** in Paseo's plugin runtime ([runtime.ts L83], [plugins.md L1751]). Ran: after 600
  seconds the tool's `signal` aborted and the agent got the text `Plugin RPC timed out: deliverer.tool.call`. It then
  carried on without an answer.
- **An answer in time continues the same turn.** Ran: the answer came back as the tool's result and no user message
  appeared.
- **Claude adds no shorter limit, by its docs.** Paseo hands Claude its tools as an in-process SDK server
  ([claude/agent.ts L4771-L4785]). Those have no idle limit, and the overall limit is about 28 hours. Calls are not moved to
  the background in non-interactive mode, which should be the case under Paseo, unless a variable asks for it
  ([Claude Code, MCP]). Not tried.
- **Other agents have limits of their own.** The MCP SDK's client gives up after 60 seconds by default
  (`DEFAULT_REQUEST_TIMEOUT_MSEC`, `@modelcontextprotocol/sdk` 1.32.3, `shared/protocol.d.ts` L57). The fake agent needed
  a longer one for this test.
- **A plugin reload ends the call.** Ran: the agent got `Plugin stopped: deliverer` at once and went on. An update of the
  plugin reloads it too.
- **A message from the human ends the call.** Ran, sent with the CLI to the fake agent: the turn was cancelled and the message started a
  new one. Claude can take a message into a running turn, so it may behave differently.
- **The call can be cut into slices.** The tool can return "not answered yet, call again" before the limit. Not tried. It
  costs a model step per slice, for as long as the human is away.

## Ending the turn

- **The tool stores the question, returns at once and tells the agent to stop.** Later the plugin sends the answers with
  `agent.send()`. Ran, answered in the browser, wide and at phone width.
- **Whether a model really stops is not proven.** The fake agent does what its script says. The tool's text is the only
  thing that asks for it.
- **The answer shows twice** if the plugin also turns the form into a summary: once there, once as the user message. The
  message is what the agent reads, so its wording is visible to the human.
- **Updating a row after its turn ended changes that turn's shown duration.** Ran: "Worked for 0s" became "Worked for 1m
  21s".
- **The form stays open when the human writes in the chat instead.** Ran. Nothing links that message to the question, so
  the plugin has to decide what it means.
- **Two answers can race**, for example from a desktop and a phone. The probe refuses the second one. Paseo has no rule
  for this, because the question is the plugin's own.

## Where the form is

- **Timeline row**: `timeline.append()` from the server and `addTimelineRenderer()` on the client. The same `id` replaces
  the row in place ([plugins.md L2922-L2955]). Ran, also while the tool call was still running.
- **Chat footer item**: `addChatFooterItem()`. It sits after the last message and above Paseo's own permission cards
  ([plugins.md L2784]). Embedded chats show it, read-only views of a provider's own subagents do not.
- **Panel**: any layout. The probe gave the form up to half the height. At phone width three questions do not fit in that,
  so the form scrolls and the chat above it shrinks to a few lines.
- **The tool call's own row** can be replaced too, with `addTimelineTransformer()` ([plugins.md L2843-L2897]). Not tried:
  the fake agent reports no tool calls, and tool names differ between providers.
- **A composer pill** can open a form in a popover, but an embedded chat shows no pills ([plugins.md L2500]).
- **Building blocks**: React Native views, plus `TextInput`, `ScrollView` and `Markdown` from Paseo. Paseo's own question
  card is not exported to plugins.
- **Agent metadata is a place for the open question.** The server writes it with `setMetadata()`, every client reads it
  with `useAgent()`, and it survives a restart ([plugins.md L1241-L1259]). Ran. It needs no call or subscription of the
  plugin's own.

## The human's attention

|                                     | Workspace and tab                                | Notification                   | After a restart            |
| ----------------------------------- | ------------------------------------------------ | ------------------------------ | -------------------------- |
| Provider's own question             | amber "needs input", ranks above everything else | yes                            | gone                       |
| Turn ended to ask                   | green "finished", ranks near the bottom          | yes, worded as a finished turn | stays if unread            |
| Tool call waits                     | "running"                                        | none                           | gone                       |
| Plugin's own notification           | none                                             | yes, the plugin's words        | nothing is sent again      |
| Plugin's badge on the workspace row | whatever the plugin draws                        | none                           | whatever the plugin stored |

- **The ranking** is needs input, failed, running, waiting, finished, done ([agent-state-bucket.ts L62]). A workspace
  shows the highest one of its agents. So one running agent hides that another ended its turn to ask.
- **"Finished" is cleared by looking**, not by answering. An embedded chat with a message box clears it too
  ([plugins.md L2489]). Ran: a question was still open and its agent no longer had attention.
- **A second finish is not announced** while the first is unread ([websocket-server.ts L3996]).
- **`notifications.send()`** reaches the active desktop or web client, or the phones by push when nobody is active. It is
  suppressed when the human is looking at that agent ([plugins.md L1053-L1110]). Ran: it returned `sent`. Whether
  one arrived was not checked. It would come on top of Paseo's own "finished" notification.
- **A plugin cannot set "needs input"** on an agent. No such call is in the SDK docs. The status comes from pending
  permissions, which only a provider raises.
- **A child agent's question does not show on its workspace.** Its attention stays in the parent's subagents track
  ([agent-lifecycle.md L437]), and an embedded chat does not show that track.

## After a restart

Ran, with one agent of each kind. The provider's own question came from a stand-in, not from Claude:

|                              | `agents.resumeOnStartup` off (default)      | on                                                                     |
| ---------------------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| Provider's own question open | question gone, agent closed, no attention   | gone, agent told `Resume working.`                                     |
| Tool call waiting            | call gone, agent closed, no attention       | gone, agent told `Resume working.` although the question is still open |
| Turn ended to ask            | form still there, "finished" kept if unread | the same; the agent is not prompted                                    |

The probe keeps every open question in agent metadata. So the form of a waiting call was still there after the restart.
Answering it reopened the agent and sent the answer as a prompt. A tool that waits therefore needs the other way as well.

## The provider's own question tool

- **The plugin sees it.** `agent.permission.before` fires with `kind: "question"` and the full questions and options. Ran
  with a form request of the Agent Client Protocol. Claude's `AskUserQuestion` becomes the same kind of request
  ([claude/agent.ts L1288-L1297], [L6522-L6627]).
- **The plugin can answer it**, with `respondToPermission()` and `updatedInput.answers`, keyed by each question's header.
  Ran. Claude also accepts the full question text as key, and refuses an answer without any
  ([claude/agent.ts L311-L348], [L386-L397]).
- **The plugin can decline it**, for example with "ask with the other tool". Ran: the agent got a decline. The Agent
  Client Protocol drops the reason ([elicitation.ts L693]). Claude's gets it ([claude/agent.ts L3487-L3503]).
- **Paseo raises the alarm first.** The attention notification goes out before the hook runs its answer
  ([agent-manager.ts L8601-L8621]).
- **Claude can be kept from using it**: `disallowedTools: ["AskUserQuestion"]` in the agent's provider options, at
  creation or in `agent.create.before` ([sdk.md, Claude]). That name is Claude's alone. Read, not tried.
- **`toolPolicy` does not fit.** `unmatched: "deny"` refuses questions on every provider, but also every tool that asks
  for permission, and children inherit it ([sdk.md, Tool policy], [tool-policy.ts]).
- **It has no recommended answer** as a field of its own in the request the plugin saw. Paseo's card shows one question
  at a time, with a tab for each.
- **"Bypass" does not silence it.** Claude's questions reach the human in that mode too ([bypass-approval.ts L27-L32]).
- **Not every provider has one.** A provider that Paseo starts from its own configuration over the Agent Client Protocol
  gets "Method not found". One that a plugin registers gets the card. Ran both.

### The permission gate

For Claude, a rule in `settings.permissions.ask` makes a plugin tool ask before each call, also in "Bypass"
([bypass-approval.ts L30]). The plugin could show its form while that request is open, then allow the call with the
answers written into its input ([claude/agent.ts L3553-L3565]). It would have no time limit and Paseo's own "needs
input". Against it: Paseo's Allow button stays visible and lets the call through without answers, a restart loses it, and
it leans on Claude. Read only.

## Child agents

- **The tool attaches in the same hook.** `agent.open.before` runs for a child, whose labels name its parent
  (`paseo.parent-agent-id`). Ran.
- **`agent.create.before` does not name the parent**, only configuration, metadata and workspace ([lifecycle.ts
  L233-L240]). So switching off Claude's question tool for children has to go by workspace, or apply to every agent there.
- **What the parent hears**, ran with one parent and child each:

  | Child                            | Parent                                                                                     |
  | -------------------------------- | ------------------------------------------------------------------------------------------ |
  | ends its turn to ask             | gets a prompt "finished" at once, with the child's last message                            |
  | waits in the tool call           | nothing until the child is really done                                                     |
  | uses the provider's own question | after about 20 seconds a prompt "needs permission", with the question and how to answer it |

- **"Finished" means idle with nothing pending** ([agent-lifecycle.md L222]). No documented way was found for a plugin to
  mark a child as still waiting. The child's last message can say that it waits. With
  `subscribe: false` on the child's creation the parent hears nothing at all, so not when it is done either
  ([paseo-tools.ts L866-L898]).
- **After the child's answer** its next turn ends, and the parent is told "finished" again. Ran for the child whose
  waiting call a restart had cut off.

## Against the briefing

- "Only the second is visible to a plugin", about prose and the provider's question tool, **holds**.
- "A turn that ends without a report means the agent is waiting for the human" **holds for ending the turn**. While a tool
  call or a provider's question waits, the turn has not ended.
- "An agent that was waiting for the human is left waiting" after a restart **holds only for an agent that ended its
  turn**. The others are cut off, and Paseo's own recovery prompts them when it is on.
- "Paseo's own per-agent attention" is enough, without notifications: **for the plugin's own questions it shows
  "finished", not "needs input"**, and looking clears it. The badge would have to carry the difference.

## Options left open

1. End the turn; wait and fall back to a prompt; or wait in slices.
2. Row, footer item, panel, or a summary row together with one of the others.
3. Switch the provider's question tool off, decline it with a pointer to the plugin's tool, or show and answer it in the
   plugin's own form.
4. For children: allow asking with a last message that says so, let them wait, or let only stage agents ask.
5. Ask for an addition in Paseo: a way for a plugin to mark an agent as needing input. It would settle the attention, the
   ranking and the parent's "finished" together.

## What ran

`node dev/paseo.ts up --with fake`, with the probe in this branch: `server/ask.ts`, `client/ask.tsx`, `shared/ask.ts` and
small additions to `dev/fake-agent.ts`. The probe is throwaway and has no tests. An agent asks with:

```sh
node dev/paseo.ts cli run --provider fake --workspace <id> --label deliverer/ask=true \
  'deliverer_ask {"delivery": "end", "surface": "footer", "questions": [{"question": "Which one?", "options": [{"label": "A"}, {"label": "B"}], "recommended": 0}]}'
```

`delivery` is `end` or `wait`, and `surface` is `footer`, `row` or `panel`. The provider `asker`, which the probe
registers, raises a provider's own question.

- [The footer form, filled in](asking-questions/footer-wide-filled.png) and [answered](asking-questions/footer-wide-answered.png)
- [The panel around an embedded chat](asking-questions/panel-wide.png)
- [Paseo's own question card in an embedded chat](asking-questions/native-wide.png)
- [Phone width, all in an embedded chat: footer, row, panel, Paseo's own card](asking-questions/phone-places.png)
- [Phone width: a waiting call, the form filled in, and answered](asking-questions/phone-answering.png)

**Not verified:**

- the phone app, where the keyboard over a form and scrolling inside it matter most
- a real Claude: whether it ends its turn when told to, whether it picks the plugin's tool over its own, whether its
  calls really wait 10 minutes, and whether it asks for permission before calling the tool
- that a notification arrives on a device
- a question left open for hours; Paseo unloads an idle agent after an hour and reopens it with the next prompt
  ([agent-lifecycle.md L49])
- whether half-typed answers survive a switch between tabs or a scroll far away

[plugins.md L1053-L1110]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L1053-L1110
[plugins.md L1241-L1259]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L1241-L1259
[plugins.md L1751]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L1751
[plugins.md L2489]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L2489
[plugins.md L2500]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L2500
[plugins.md L2784]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L2784
[plugins.md L2843-L2897]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L2843-L2897
[plugins.md L2922-L2955]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L2922-L2955
[plugins.md L2959]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/plugins.md?plain=1#L2959
[sdk.md, Claude]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/sdk.md?plain=1#L391-L442
[sdk.md, Tool policy]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/sdk.md?plain=1#L79-L99
[agent-lifecycle.md L49]: https://github.com/getpaseo/paseo/blob/v0.22.4/docs/agent-lifecycle.md?plain=1#L49
[agent-lifecycle.md L222]: https://github.com/getpaseo/paseo/blob/v0.22.4/docs/agent-lifecycle.md?plain=1#L222
[agent-lifecycle.md L437]: https://github.com/getpaseo/paseo/blob/v0.22.4/docs/agent-lifecycle.md?plain=1#L437
[runtime.ts L83]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/plugins/runtime.ts#L83
[lifecycle.ts L233-L240]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/plugin/src/server/lifecycle.ts#L233-L240
[agent-state-bucket.ts L62]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/protocol/src/agent-state-bucket.ts#L62-L97
[websocket-server.ts L3996]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/websocket-server.ts#L3996
[agent-manager.ts L8601-L8621]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/agent-manager.ts#L8601-L8621
[paseo-tools.ts L866-L898]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/tools/paseo-tools.ts#L866-L898
[tool-policy.ts]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/tool-policy.ts
[elicitation.ts L693]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/plugin/src/server/acp-internal/elicitation.ts#L693
[bypass-approval.ts L27-L32]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/bypass-approval.ts#L27-L32
[bypass-approval.ts L30]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/bypass-approval.ts#L30
[claude/agent.ts L311-L348]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/agent.ts#L311-L348
[L386-L397]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/agent.ts#L386-L397
[claude/agent.ts L1288-L1297]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/agent.ts#L1288-L1297
[claude/agent.ts L3487-L3503]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/agent.ts#L3487-L3503
[claude/agent.ts L3505]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/agent.ts#L3505-L3517
[claude/agent.ts L3553-L3565]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/agent.ts#L3553-L3565
[claude/agent.ts L4771-L4785]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/agent.ts#L4771-L4785
[L6522-L6627]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/claude/agent.ts#L6522-L6627
[Claude Code, MCP]: https://code.claude.com/docs/en/mcp#time-limits-on-mcp-tool-calls
