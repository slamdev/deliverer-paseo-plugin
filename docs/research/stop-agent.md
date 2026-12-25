# Ways a plugin can stop an agent

Research for [Ways a plugin can stop an agent](https://github.com/slamdev/deliverer-paseo-plugin/issues/48).

**Answer.** Paseo has just added the missing call: `paseo.agents.ref(id).cancel()`. It was [merged on 2026-12-25][14900]
and is in the nightly `0.22.5-nightly.20261225.1`, not yet in a stable release (0.22.4 is the latest). It stops the turn
in milliseconds and leaves the chat open and usable. On 0.22.4 the documented call with the same visible result is
`reload()`, which also restarts the provider session. Neither stops child agents, and by default a child that ends or is
stopped afterwards **wakes its stopped parent**.

**Ran** means tried from plugin code with the fake agent in a throwaway Paseo, with the code in
[`stop-agent/`](stop-agent/) and the changed `dev/fake-agent.ts`. **Read** means source or docs only. Source links go to
getpaseo/paseo at `v0.22.4` unless they say otherwise.

## The ways, for one agent in the middle of a tool call

Each was tried with one message queued behind the running turn.

| Way                                                      | Works on | Documented for plugins                          | Status after       | Queued message           | Tried                                                   |
| -------------------------------------------------------- | -------- | ----------------------------------------------- | ------------------ | ------------------------ | ------------------------------------------------------- |
| `handle.cancel()`                                        | nightly  | yes, on `main` ([#14931][14931])                | `idle`             | kept, held               | ran on the nightly, 6 ms; absent on 0.22.4, ran         |
| `handle.reload()`                                        | 0.22.4   | yes, as a side effect ([sdk.md L124][sdk])      | `idle`             | kept, held               | ran on both, about 300 ms                               |
| `paseo stop <id>`, started by the plugin                 | 0.22.4   | the command is ([cli.md L149][climd])           | `idle`             | kept, held               | ran on 0.22.4, 138 ms                                   |
| `cancelAgent` on a daemon client of the plugin's own     | 0.22.4   | no, "unsupported" ([client README L27][readme]) | `idle`             | kept, held               | ran on 0.22.4, 39 ms                                    |
| `handle.send(text, { activeTurnBehavior: "interrupt" })` | 0.22.4   | yes                                             | a new turn runs    | sent when that turn ends | ran on 0.22.4: replaces, does not stop                  |
| `handle.archive()`                                       | 0.22.4   | yes ([sdk.md L133][sdk])                        | `closed`, archived | **deleted**              | ran on 0.22.4                                           |
| `cancel_agent`                                           | 0.22.4   | as an agent tool only ([mcp.md L277][mcp])      | as `cancel()`      | as `cancel()`            | read: an agent calls it, plugin code has no call for it |

- **One mechanism.** `cancel()`, `paseo stop`, `cancelAgent` and the tool all end in the same daemon function,
  [`cancelAgentRunCommand`][cmd] ([request handler][req], [tool][tool]).
- **`reload()` is that stop plus a restart.** The request [first cancels the run the same way][refresh], then closes and
  resumes the provider session, runs `agent.open.before` again (ran: reason `refresh`), and drops the session's
  background work and provider-owned subagents ([agent-manager.ts L3655][reopen], read). It also unarchives an archived
  agent (read). Paseo's lifecycle doc says "a reload … [is] not a Stop" ([L164][life]); the queue was held all the same,
  in three runs out of three.
- **`archive()` is not final.** A message from the human brought the agent back, and it answered (ran). But the queue is
  gone, and children go with it: they are archived too, except those in another workspace or open in a tab
  ([agent-lifecycle.md L130][life], read).
- **An own daemon client** compiles into the plugin and connects, but needs the daemon's address, and its password where
  one is set (password case not tried). The plugin's process has `PASEO_HOME` and no other `PASEO_*` variable (ran).
  `paseo stop` needs the CLI to be found from that process; the probe started it by path, through
  `dev/paseo.ts cli`.

## What a stop leaves behind

The same for `cancel()` on the nightly and the own client on 0.22.4, all ran unless marked.

- **The chat** keeps everything said so far. The human's next message starts a normal turn.
- **A half-finished tool call** is shown as `canceled`. A plugin tool's handler sees its `signal` abort. Nothing
  else ends its code, so a handler that ignores the signal runs on (read).
- **Queued messages** are held, not dropped. They run right after the human's next message, on their own.
- **An open permission request** is withdrawn, and the agent goes to `idle`. So a stop also ends an agent that is waiting
  on one. A provider's own question arrives as the same kind of request (read), but none was tried.
- **The turn** ends for hooks as `agent.turn.after` with `outcome.kind` `"canceled"`. The outcome does not say who
  stopped it.
- **An idle agent** is left alone and the call succeeds. The answer does not say whether anything was stopped.
- **An agent that ignores the stop** takes 10 seconds. Paseo then kills its process, and the next message reopened the
  session. That is how it handles ACP agents ([acp-agent.ts L3126][acp]); other providers have their own code.
- **A refusal is possible** (read): if the provider does not confirm, the call rejects and the turn goes on
  ([L119][life]).

## Child agents and other workspaces

- **Any agent by its id.** Stopping a child, and a child in another workspace, works like stopping any agent (ran).
- **No cascade.** Stopping a parent leaves its children running (ran). A plugin has to stop each one.
- **A child wakes its stopped parent.** `create_agent` subscribes the parent to the child unless told
  `subscribe: false` ([paseo-tools.ts L1503][create]). When the child then ends, or is stopped, Paseo sends the parent a
  notice, and that starts a new turn. Seen every time the parent was stopped first, in the same and in another workspace.

| Order                                                                         | Result, ran on both versions                                                                      |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Parent stopped, child left to end by itself                                   | parent starts a new turn                                                                          |
| Parent stopped, then the child                                                | parent starts a new turn                                                                          |
| Child stopped, then the parent, a second or more later                        | parent stays stopped; the notice waits in its held queue, and runs after the human's next message |
| Parent stopped, child created with `subscribe: false` (by hand, nightly only) | parent stays stopped                                                                              |

The notice waits only while the parent has a turn running. A parent that is already idle when its child is stopped is
woken in the second row's way (inferred, not run on its own). Stopping both at the same moment was not tried.

## The addition in Paseo

- **Exactly the small one expected.** `cancel(options?)` on the agent handle, over the request the daemon already served,
  with no server or protocol change ([#14900][14900]). The same change adds `delete`, `unarchive`, `rewind`, `applyConfig`
  and more to the handle.
- **It was asked for since 2026-10-01** ([discussion 5836][5836], [6267][6267]). Two outside pull requests with it,
  [#5692][5692] and [#11123][11123], were closed, the second with "features enter Paseo through workflow discussions".
  The maintainer then built it, about twelve weeks after the request.
- **How contributions go.** ["Pull requests are closed by default"][contrib]; features start as a discussion, with no
  promise. Focused bug fixes are welcome. Of the last 300 merged pull requests, 24 came from someone other than
  `boudra`, the maintainer, and the bots, merged after a median of 3 hours. That says nothing about the ones closed.
- **How releases go.** 20 stable releases between 2026-12-03 and 2026-12-23, so about one a day, and nightlies in
  between. `cancel()` was in a nightly 5 hours after its merge. No date is given for the next stable release.
- **Open fix nearby.** After a daemon restart, a stop does not catch an agent that is still being reopened, and its turn
  runs anyway ([#13943][13943], open, read).

## Options for a later decision

1. Require the first stable Paseo with `cancel()`.
2. Support 0.22.4 through `reload()`, and accept the restarted session.
3. Use `cancel()` where it exists and `reload()` where not.

For children, in any of them: stop children before their parent, have them created with `subscribe: false`, or accept the
extra turn.

## Not verified

- A real Claude, Codex or other provider. All runs used the fake agent over ACP. Claude's own subagents and background
  commands after a stop were not looked at.
- What the app shows. State was read through the SDK, not on screen.
- The stable release that will carry `cancel()`: only the nightly was run.

## Running it again

With `npm ci` done, or a nightly of `@getpaseo/cli`, `server` and `plugin` installed with `--no-save`:

```sh
node dev/paseo.ts up --with fake
node dev/paseo.ts cli plugin install "$PWD/docs/research/stop-agent/plugin"
node dev/paseo.ts cli workspace create --isolation local --path . --title "Made-up work"    # twice
node docs/research/stop-agent/probe.ts <workspace> <other workspace> reload own_client deep:own_client events
node dev/paseo.ts down
```

A way with `deep:` in front also runs the idle, waiting, ignoring and child scenarios. In the child scenarios the woken
parent ends in `error`, because the fake agent cannot read the notice as a script line. That it ran at all is the result.

[14900]: https://github.com/getpaseo/paseo/pull/14900
[14931]: https://github.com/getpaseo/paseo/pull/14931
[13943]: https://github.com/getpaseo/paseo/pull/13943
[11123]: https://github.com/getpaseo/paseo/pull/11123
[5692]: https://github.com/getpaseo/paseo/pull/5692
[5836]: https://github.com/getpaseo/paseo/discussions/5836
[6267]: https://github.com/getpaseo/paseo/discussions/6267
[contrib]: https://github.com/getpaseo/paseo/blob/main/CONTRIBUTING.md#if-you-still-want-to-submit-a-pull-request
[sdk]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/sdk.md?plain=1#L124-L133
[climd]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/cli.md?plain=1#L149
[mcp]: https://github.com/getpaseo/paseo/blob/v0.22.4/public-docs/reference/mcp.md?plain=1#L277
[readme]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/client/README.md?plain=1#L27
[life]: https://github.com/getpaseo/paseo/blob/v0.22.4/docs/agent-lifecycle.md?plain=1#L110-L164
[cmd]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/lifecycle-command.ts#L54
[req]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/session.ts#L6447
[refresh]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/session.ts#L6412
[tool]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/tools/paseo-tools.ts#L3021
[create]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/tools/paseo-tools.ts#L1503
[reopen]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/agent-manager.ts#L3655
[acp]: https://github.com/getpaseo/paseo/blob/v0.22.4/packages/server/src/server/agent/providers/acp-agent.ts#L3126
