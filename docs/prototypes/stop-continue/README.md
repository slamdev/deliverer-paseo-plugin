# Probe: stopping a run's agents and continuing them

Throwaway, never merged. For [Stop, Retry and Set result](https://github.com/slamdev/deliverer-paseo-plugin/issues/62).
Paseo `0.22.5-nightly.20261225.1`, parents created by the plugin with `background: true`, no app opened. The fake agent,
except where it says Claude (`claude-haiku-5-5`, Claude Code 2.1.358, mode `default`).

`[AGENT=claude] bash dev/probe.sh <instance> <scenario>…` runs scenarios from `server/probe.ts`, and
`node dev/show.mjs <log>` prints a log. The logs are beside this file; `ms` counts from the start of each scenario.

**The guard** is what the plugin might do: it notes which agents are stopped, and cancels a turn that starts in one of
them, unless `agent.message.before` fired for that agent first.

## Stopping

| Case | Seen | Runs |
| --- | --- | --- |
| Parent idle and waiting, child in a turn; either order | The parent wakes 2 s after the child stopped. `cancel()` on the idle parent does nothing. | 3 of 3 |
| Same, parent stopped again once it woke | It stays stopped. | 1 |
| Same, with the guard | The woken turn is cancelled within 13 ms, and nothing follows in 6 to 8 s. | 7 of 7, 2 with Claude |
| Parent, child, grandchild, with the guard | One wake per level: child after 2 s, parent after 4 s. Then quiet. | 1 |
| Parent and two children in a turn, one child in another workspace; children first | The parent stays stopped. Its notices are held, and it shows `waitingOn: 2` until it is written to. | 3 of 3 |
| Same, parent first, or all at the same moment | The parent wakes after 2 s. | 1 each |
| Same, with the guard | Cancelled, then quiet. | 3 of 3 |

## Continuing

| Case | Seen |
| --- | --- |
| Child and parent written to, in either order | The parent's `waitingOn` counts its children again, and it is woken once 2 s after they end. 7 of 7, 2 with Claude. |
| Parent first, child 2.5 s later | The same in the end, but in between the parent is `idle` with `waitingOn: 0`, as if it had stopped without a report. |
| Parent's notices still held (it was stopped in a turn, children first) | They run as a turn of their own right after the one that "Continue" started, while the children work. 2 of 2, either order. |

**Claude**, twice, once per order: two children with a 48 s command each, stopped after about 12 s. After continuing, the
parent said it would wait, started no other agent, was woken once, and gave the right sum. Both children ran their
command again from the start.

## The notice

Paseo sends the parent one per child, and both arrive in one turn. It is an item `tool_call` named `agent_errored`:

```text
Agent <id> (<title>) was canceled.

Server: <server id>

<agent-response>
<the child's last message, if it had one>
</agent-response>
```

A child that ends normally sends `agent_finished`, with "finished." in the first line.

## Who started a turn

- **`agent.turn.before`** does not say: it has the agent and the turn's id only.
- **`agent.message.before`** fires before the turn for a message from the CLI or the plugin, both with the source `user`,
  and not for a notice. The guard used this: the message sent from the CLI ran, the notices did not.
- **The turn's first timeline item**, read at its end, is `user_message` for the one and a `tool_call` named
  `agent_errored` or `agent_finished` for the other.

## Not tried

- The app, so a message a person types there. The CLI stood in for it.
- A real Claude with notices still held, or stopped in the middle of its own turn as a parent.
- A guard that has to work after a restart of Paseo or a reload of the plugin.

## Names in the logs

A scenario with "parentfirst" anywhere in its name also stops the parent first, so
`mid-childrenfirst-guard-continue-parentfirst` did not stop the children first. `held-notice.jsonl` is the run that did.
