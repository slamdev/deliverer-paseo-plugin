# Probe: what a plugin sees of its agents, live and after a restart

Throwaway, never merged. For [Running, waiting or failed](https://github.com/slamdev/deliverer-paseo-plugin/issues/61).
Paseo `0.22.5-nightly.20261225.1` and the fake agent, in throwaway Paseos. No real Claude, no app opened.

`bash dev/probe.sh <instance> <live|graceful|crash> <resumeOnStartup true|false> [hidden]` runs one case. The logs are beside
this file; `ms` counts from the start of the plugin's server part.

## Restart

`server.paseo` and `server.dataDir` are new since 0.22.4 and are in the nightlies only.

| Case                   | Log                 | Seen                                                                                                                                     |
| ---------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| graceful, recovery off | `offgraceful.jsonl` | The plugin listed its agents 18 ms after its start and sent its "continue" to the three open turns, a child included. Each ran one turn. |
| crash, recovery off    | `offcrash.jsonl`    | The same.                                                                                                                                |
| graceful, recovery on  | `ongraceful.jsonl`  | The plugin read the setting and sent nothing. Paseo resumed the same three agents. Each ran one turn.                                    |

- "Open turns" are those the plugin had noted at `agent.turn.before` and not struck out at `agent.turn.after`.
- The parent, idle and waiting for its child, was woken by Paseo when the continued child ended, in all three cases.
- An agent that waited on a permission counts as an open turn. Its question is gone, and it is told to continue.
- After a restart the hooks gave `agent.title` as `null`; the ids are right.

## Live

`live.jsonl`

| Case                                              | Seen                                                                                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| parent's turn ended, child still works            | parent `idle`, attention `finished`, `waitingOn: 1`                                                                                      |
| the child fails                                   | child `error` with the message in `lastError`; Paseo starts a new turn of the parent 2 seconds later, and `waitingOn` stays 1 until then |
| the child asks for permission                     | the parent gets a new turn, and `waitingOn` stays 1                                                                                      |
| child created with `subscribe: false`             | parent's `waitingOn` is 0                                                                                                                |
| an agent's turn fails                             | outcome `failed` with message and code, status `error`; a message starts a new turn and clears it                                        |
| a person stops an agent                           | outcome `canceled`, reason `Interrupted`; status `idle`, no attention                                                                    |
| an agent is archived in the middle of a turn      | `agent.turn.after` with `canceled` first, then `agent.archive.after`                                                                     |
| its workspace is archived in the middle of a turn | `agent.archive.after` and `workspace.archive.after`, no `agent.turn.after`                                                               |

## Hidden agents

`hiddenlive.jsonl`, `hiddenoff.jsonl`, `hiddencrash.jsonl` and `hiddenon.jsonl` repeat the cases with parents that the
plugin created with `background: true`, as stage agents are. Their children are hidden too.

- Restart, continuing, `waitingOn`, failed turns and the waking of a parent were the same.
- **Attention stays empty in every case**, also after a failure and at a permission prompt. Paseo tells nobody.
- `agents.list()` leaves them out unless it is given `filter: { includeBackground: true }`.
