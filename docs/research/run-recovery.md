# What a run can recover after a restart or plugin update

Research for [#49](https://github.com/slamdev/deliverer-paseo-plugin/issues/49), on Paseo 0.22.4. Findings only: where a
product choice is open, the options are named and none is picked.

- **Ran** means tried in a throwaway Paseo with the fake agent. **Read** means taken from Paseo's code or docs at tag
  `v0.22.4`, and not run.
- Source paths are relative to <https://github.com/getpaseo/paseo/tree/v0.22.4>. `server/` stands for
  `packages/server/src/server/`.
- The probe is on this branch and is never merged: `server/probe.ts`, `dev/probe*.sh`, `dev/probe-view.mjs`, and extra
  script lines in `dev/fake-agent.ts` (`sleep`, `ask`, cancelling, and any unknown line is taken as a prompt).

## Short answer

1. **The data survives; the way to reach it does not come by itself.** Labels, metadata, the timeline and the plugin's
   own files survive. But a plugin's server part gets no Paseo API when it starts, only inside a hook, a call from its
   client part or a tool call. With Paseo's recovery off, nothing called the plugin for the 9 seconds we waited after a
   restart.
2. **Paseo does not record "cut off" where a plugin can read it.** After a graceful restart every agent is `closed`. The
   plugin needs a record of its own, checked against the timeline.
3. **`agents.resumeOnStartup` also prompts agents that were waiting on a question or permission,** and the question is
   gone. It covers child agents. A plugin can read the setting. A second "continue" from the plugin does arrive.
4. **Own files belong outside the plugin's folder.** An update deletes that folder. Settings storage survives, but the
   server part cannot write to it.
5. **A plugin tool call in flight during a reload fails with "Plugin stopped: …".** The agent's turn goes on, and later
   calls reach the new instance.

## 1. What survives

|                                                    | Daemon restart                            | Plugin reload or update | Evidence                                                                                                           |
| -------------------------------------------------- | ----------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Agent labels and metadata, workspace metadata      | yes, graceful and crash                   | yes                     | Restart ran. Reload read: they belong to the daemon, not the plugin. `public-docs/reference/plugins.md:1259`       |
| Timeline, with a cut-off turn's text so far        | yes, graceful and crash                   | yes                     | Ran. Kept in SQLite, `docs/data-model.md:215-221`. A power loss can drop the last writes, `docs/data-model.md:204` |
| Plugin-made timeline rows                          | no                                        | not tried               | Read, `docs/plugins.md:1080-1083`                                                                                  |
| Pending question or permission                     | **no**                                    | yes, still pending      | Ran. A closed agent always reports an empty list, `server/agent/agent-projections.ts:351`                          |
| Running turn                                       | no                                        | yes, keeps running      | Ran                                                                                                                |
| A finished turn the plugin never heard about       | the event is lost, the result is readable | same                    | Ran, see below                                                                                                     |
| The plugin's memory, timers and waiting tool calls | no                                        | no                      | Ran                                                                                                                |

**A finished turn the plugin missed.** Hook events are not replayed (`public-docs/reference/plugins.md:1996`).

- The plugin was switched off, an agent finished, and the plugin was switched on: no event came. The agent read as
  `idle`, attention `finished`, with its whole last turn in the timeline.
- The same gap exists inside a plain reload. Two agents ended their turn while the plugin was reloading, and neither
  the old nor the new instance got `agent.turn.after`.

## 2. When the plugin can act at all

- **No API at start.** The object handed to `contribute` holds only registration methods and `notifications`. Ran: its
  keys were `handle`, five `register…` methods, `notifications`, `addHook`, `on` and `before`. Read:
  `packages/plugin/src/server/contracts.ts:45-80`. The API object exists in the plugin's process by then, but is not
  handed over: `server/plugins/plugin-process.ts:610-628`.
- **With recovery off, no hook fired** in the 9 seconds after a restart, graceful or crash, until we started an
  unrelated agent. After a plugin reload it was the same until an agent called a tool.
- **With recovery on, `agent.open.before` fires** with reason `resume` for each resumed agent, a few milliseconds after
  the plugin starts. Plugins start first (`server/bootstrap.ts:2345` and `:2357`).

Ways to get the API after a start:

| Way                                                             | Limit                                                | Status                                              |
| --------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------- |
| The plugin's client part calls the server part when it loads    | needs an open app                                    | read: `client.paseo` and RPC handlers have the API  |
| Any hook, also of an agent outside the run                      | arrives when something else happens                  | ran                                                 |
| Paseo's own recovery                                            | only when the setting is on and an agent was cut off | ran                                                 |
| The plugin's process runs the `paseo` CLI against its own Paseo | an outside program; the plugin has to find it        | ran: the first call answered, right after the start |
| Paseo hands the API to `contribute`                             | a change in Paseo                                    | not in 0.22.4                                       |

## 3. Telling a cut-off agent from one that had ended its turn

What the plugin reads after the restart, with recovery off (ran):

| Before                  | Status after graceful restart | Status after crash | Attention  | Last turn in the timeline                                                       |
| ----------------------- | ----------------------------- | ------------------ | ---------- | ------------------------------------------------------------------------------- |
| ended its turn          | `closed`                      | `idle`             | `finished` | complete                                                                        |
| in the middle of a turn | `closed`                      | `closed`           | none       | the text so far                                                                 |
| waiting on a permission | `closed`                      | `closed`           | none       | same as mid-turn after a crash; the cancelled question after a graceful restart |
| in a plugin tool call   | `closed`                      | `closed`           | none       | the prompt only                                                                 |
| child agent, mid-turn   | `closed`                      | `closed`           | none       | the text so far                                                                 |

- **Status does not separate them.** A graceful restart closes all agents. At startup Paseo also turns `running` into
  `closed` before plugins start (`server/agent/restart-recovery/index.ts:23-38`, `server/bootstrap.ts:1254`). An agent
  idle for an hour is `closed` too (`docs/agent-lifecycle.md`, "Runtime residency").
- **Paseo's own mark is out of reach.** `resumeOnStartup` on the agent's record is not part of what a plugin gets, and
  is false when the setting is off (`server/agent/restart-recovery/index.ts:27-29`; the payload is
  `packages/protocol/src/messages.ts:1079-1137`).
- **Attention is a hint only.** `finished` proves a finished turn. Its absence proves nothing, because it is cleared
  when the human opens the chat (read, `docs/agent-lifecycle.md:449`).
- **The timeline has no "turn ended" row.** For Claude, a completed turn can carry `turnMetrics` on its last row
  (read, `server/agent/providers/claude/agent.ts:6315`). The fake agent sends none, so this was not seen.

**The plugin's own record works, with one hole.** Write down each `agent.turn.before` and `agent.turn.after`, and each
`agent.permission.before` and `.after`. A turn that started and never ended was cut off.

- **Graceful restart, ran:** a cut-off agent gets no `agent.turn.after`. It gets `agent.close.after` while the plugin
  still runs. Paseo waits up to 5 seconds for these handlers (`server/bootstrap.ts:2492-2497`, `:2604`).
- **Graceful restart, waiting agent, ran:** `agent.permission.after` arrives first, as `deny` with the message
  "Permission request canceled". Taken at face value it looks like the human's answer. The `agent.close.after` that
  follows is what tells them apart.
- **Crash, ran:** no event at all.
- **The hole:** a turn that ends while the plugin reloads looks open in the record. While the daemon lives, the agent's
  live status corrects it. If the daemon restarts before the plugin has checked, only attention and the timeline are
  left.

**After Paseo's recovery has run,** a resumed agent is `running`, or `idle` once done. Its last turn starts with a user
message equal to `agents.resumePrompt`, by default `Resume working.` (ran). `agent.open.before` with reason `resume`
alone is no proof, because a person's prompt to a closed agent opens it with the same reason (read,
`public-docs/reference/plugins.md:1163`).

## 4. What `agents.resumeOnStartup` does

| Agent                                                        | Setting on, graceful and crash (ran)                                     | Setting off (ran)             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------- |
| Stage agent, mid-turn or in a tool call                      | gets `Resume working.` once                                              | stays `closed`                |
| **Agent waiting on a permission**                            | **gets `Resume working.` too; the question is not asked again by Paseo** | stays `closed`, question gone |
| Agent that had ended its turn, also with a question in prose | left alone                                                               | left alone                    |
| Child agent, mid-turn                                        | resumed by itself, like any agent                                        | stays `closed`                |
| Parent waiting for that child                                | gets the usual "child finished" message later, and works on              | was told nothing in 9 seconds |

- **Why waiting agents are prompted:** a pending permission is part of a running turn, so the agent counts as `running`
  (ran: status `running` with one pending permission). Paseo selects on that status alone.
- **Not covered:** archived agents and agents in archived workspaces (read, `docs/agent-lifecycle.md:23-24`).
- **No guarantee:** Paseo calls it best effort; a crash at the wrong moment can lose or repeat the prompt (read,
  `docs/agent-lifecycle.md:32-34`).
- **A plugin can read it:** `paseo.config.get()` returned `resumeOnStartup` and `resumePrompt` in both states (ran). It
  can also be changed through `paseo.config.patch()` (read, `packages/protocol/src/messages.ts:385-386`).

**A second prompt from the plugin**, sent 1.5 seconds after the agent was reopened (ran):

- **Default behaviour, `interrupt`:** the resumed turn was cancelled, and the plugin's prompt started a new one.
- **`queue`:** the resumed turn finished, then the plugin's prompt ran as another turn.

So both ways the agent is prompted twice. Options:

- read the setting, and leave it to Paseo when it is on
- wait and prompt only agents whose timeline shows no resume prompt
- require the setting to be on, and have the plugin prompt nobody
- require it to be off, and have the plugin do all of it, given a way to act at start (section 2)

**Keeping a waiting agent waiting while the setting is on.** Throwing in `agent.open.before` stopped Paseo's prompt: the
agent stayed `closed` and got nothing (ran). The same hook runs when a person writes to that agent, so the plugin would
have to stop throwing by then. The alternatives are to let the resumed agent ask again, or to keep the question in the
plugin's own files and show it again.

## 5. Where to keep files

| Place                                                                  | Reload | Update      | Removal | Notes                                                                                                             |
| ---------------------------------------------------------------------- | ------ | ----------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| The plugin's own folder                                                | kept   | **deleted** | deleted | Ran with an install from Git: each version gets a new folder and the old one goes. `server/plugins/index.ts:1296` |
| A folder of the plugin's own in Paseo's home, here `plugin-data/<id>/` | kept   | kept        | kept    | Ran. Also kept over a daemon restart and a crash. No Paseo rule or API covers it                                  |
| Settings storage, `plugin-settings/<id>/`                              | kept   | kept        | deleted | Update and removal ran. `docs/plugins.md:1154-1157`                                                               |
| Agent and workspace metadata                                           | kept   | kept        | kept    | Restart ran, the rest read. Goes with the agent or workspace                                                      |

- **Paseo names no data folder for plugins.** The docs mention settings and metadata only.
- **Finding Paseo's home:** the plugin's process had `PASEO_HOME` in its environment, because the throwaway sets it.
  Without it Paseo uses `~/.paseo` (read, `server/paseo-home.ts:15`), so a plugin has to do the same.
- **The plugin cannot ask where its own folder is:** the bundle is evaluated without a file name, and
  `import.meta.url` was empty (ran). The working directory is the daemon's.
- **Settings storage suits what a person sets.** The server part can read it and hear of changes, but has no write
  (`packages/plugin/src/server/contracts.ts:41-44`); saving goes through the client. It has a version and a `migrate`
  function, and data from a newer version reads as `invalid` instead of being dropped (read,
  `server/plugins/settings/index.ts:112-117`).
- **Metadata suits small facts that tie an agent to a run.** Hooks carry it, so the plugin knows an agent's run without
  a lookup. Setting a key replaces its whole value.

## 6. A plugin tool call during a reload

All ran, with the agent's own turn never interrupted:

- **A call in flight:** the agent at once gets the text "Plugin stopped: deliverer". Paseo marks it as an error (read,
  `server/plugins/runtime.ts:1165-1168`). The handler's `signal` aborts. Whether the handler obeys it makes no
  difference to the agent.
- **What the handler did before that stays done.** So the agent can be told "stopped" about a result the plugin has
  already stored, and may report it again.
- **A call made during the reload** waits for the new instance. An agent made 60 calls in a row across a reload: 15
  answered by the old instance, 1 "Plugin stopped", 44 by the new one.
- **A later call in the same turn** goes to the new instance, after `agent.open.before` has run with reason `refresh`.
- **An update behaves like a reload** for the call in flight.
- **A pending permission of the agent itself** is untouched by a reload.
- **A daemon restart** cuts the turn and the call with it. The agent never sees a result for the call.

If the new version fails to start on an update, Paseo goes back to the old version (read,
`server/plugins/index.ts:1255-1270`). A failed reload stays failed (read, `docs/plugins.md:98-100`).

## Against the briefing

- "After a plugin reload or daemon restart the plugin rebuilds runs from its own files and from metadata": it can read
  its files at once, but metadata and agents only once something hands it the API (section 2).
- "The daemon restarts: the plugin prompts every agent that was in the middle of a turn": with Paseo's setting on, Paseo
  has already done so. With it off, the plugin has nothing to prompt with until it is called.
- "An agent that was waiting for the human is left waiting": not so with the setting on, and in both cases its question
  or permission is gone.

## Not verified

- A real provider. How Claude takes the resume prompt after a cut-off question, whether it asks again, and whether its
  finished turns carry `turnMetrics` in practice.
- The client part calling the server part after a restart, with an app open.
- A power loss, a failed update, and an install from npm.
- Attention being cleared by the human, and agents closed after an idle hour.
- How long the plugin stays uncalled with recovery off, beyond the 9 seconds.
