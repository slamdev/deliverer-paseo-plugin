# Fake agent that really calls plugin tools

Research for [Fake agent that really calls plugin tools](https://github.com/slamdev/deliverer-paseo-plugin/issues/3).

**Answer.** A scripted ACP agent of about 100 lines. Paseo starts it as a custom provider, hands it the address and
token of its own MCP server, and the agent makes real MCP calls to it. Plugin tools attached in `agent.open.before` and
Paseo's own `create_agent` both arrive through that one server. It ran against the released daemon, 0.22.4, with no
model and no credential.

`[P]` links go to [getpaseo/paseo at `51e8c22`][P], a few days after 0.22.4. "Same in 0.22.4" means the published
`@getpaseo/server@0.22.4` was checked too.

## How a tool reaches an agent

- Paseo delivers its own tools and plugin-attached tools together, natively or over HTTP MCP, depending on what the
  provider supports ([agent-manager.ts L10365-L10421][mgr], [plugin docs L2117][docs-tools]). A provider with neither
  gets no plugin tools.
- For HTTP, Paseo adds an MCP server named `paseo` to the session, with a bearer token bound to that agent
  ([runtime-mcp-config.ts L34-L62][mcp]). That token is how a tool handler knows its caller.
- ACP providers get this in `session/new`, unless they declare `mcpCapabilities.http: false`
  ([acp-agent.ts L3705-L3714][acp], same in 0.22.4; [custom-providers.md L568][custom]).
- Plugin providers get it in `session.open` as `config.mcpServers`. Paseo marks every plugin provider as supporting MCP
  and never as supporting native tools ([plugin-provider.ts L2443][pp], same in 0.22.4).
- **Claude is different**: it takes the tools natively, through an in-process MCP server
  ([claude/agent.ts L509 and L4894][claude]). A fake agent on HTTP MCP runs the same tool handlers, but not Claude's
  delivery path.

## Options compared

| | Plugin tool | `create_agent` | Scripted per test by | Code we own | Kept working across Paseo releases by |
|---|---|---|---|---|---|
| **Scripted ACP agent** | yes, run | yes, run | a JavaScript function per script file; the model name can pick a scenario | ~100 lines and 2 npm packages | two public protocols, ACP v1 and MCP; no Paseo import |
| Own provider via `registerProvider` | yes by source, not run | yes by source, not run | anything we build | more: we also write the session and turn events ACP gives us (Paseo's example is 463 lines, with no MCP client) | Paseo's own provider API, so it moves with Paseo |
| `paseo-scripted-provider` 0.5.1 | **no** | **no** | YAML/JSON scenarios, the richest of the four | none | its author; built against 0.16.2 |
| Built-in `mock` | **no** | **no** | fixed behaviours only | none | Paseo, as an internal development tool |

### Scripted ACP agent

It can be registered two ways, and both were run with the same agent file:

- **`config.json`** (`extends: "acp"`): needs no plugin code, so the plugin under test stays untouched. `paseo logs`
  showed its tool calls only as `[Other]`.
- **`runAcpProvider`** from a small test-only plugin: `paseo logs` showed proper names (`Create agent`,
  `Report result`) with their input. Better if a test or screenshot looks at the chat.

The script receives the prompt, the model and `callTool`, and is re-read on every turn. This matters for `deliver`: the
plugin writes the stage prompts itself, so a test cannot hide instructions in them, but it can branch on their text or
on the model set in a stage's settings row.

### `paseo-scripted-provider` and its testkit

- The README is right: tool calls are display-only, "Nothing is ever executed" (`README.md` L28, L173). "Real MCP calls
  from scripts" is on its roadmap (L346). 0.5.1 is the newest version on npm.
- Paseo does hand it the MCP servers. It records only their **names** and drops the addresses and tokens
  (`server/provider.ts` L101 and L114-L116); the session object that plays the script never gets them (L82-L97).
- Its testkit starts the daemon with `mcp: { enabled: false }` (`daemon.mjs` L236). That turns Paseo's tools off
  ([config.ts L585][cfg585]), and plugin tools with them, unless `daemonConfig` overrides it. It also always installs its own provider.
- It stays useful for what it does well: streaming, permission cards and long chats without tool calls.

### Built-in `mock`

Reachable in the released daemon, but useless here. `PASEO_NODE_ENV=development` adds `mock` and `mock-slow`
([config.ts L710][cfg], [provider-registry.ts L966][reg]); the proof saw both listed. Both declare
`supportsMcpServers: false` and neither takes native tools ([mock-load-test-agent.ts L63][mock],
[mock-slow-provider.ts L20][slow], same in 0.22.4), so no tool ever reaches them.

## The proof

[`fake-agent/`](fake-agent/) holds [the agent](fake-agent/fake-agent.mjs), [its script](fake-agent/scenario.mjs), a
[plugin](fake-agent/plugin/index.server.ts) that attaches `report_result` in `agent.open.before`, and
[the runner](fake-agent/proof.mjs). Copy the directory outside the repo, then:

```sh
npm install && npm run proof   # about 8 seconds
```

The runner starts `@getpaseo/cli@0.22.4` in a temporary home on a free `127.0.0.1` port, relay off, built-in providers
disabled, no `PASEO_*` variable inherited. For each of the two registrations it checks that:

- the parent agent calls `create_agent`, and Paseo starts the child in the parent's workspace with the parent as its
  `ParentAgentId`
- the child, on a second model name, calls `report_result` itself, and the plugin's handler sees the child's id
- the parent calls `report_result`, and a call with invalid input comes back as an error without reaching the handler
- `paseo stop` ends a hanging turn, and a script that throws puts the agent in `error`
- after a daemon restart, the idle parent resumes and calls the plugin tool again

Result on 2026-12-25, Node 26.15.1 on Linux: all passed for both registrations. Each agent saw 48 tools.

## Not proven

- **Claude's own path.** Native delivery, tool permission prompts, and whether a real model chooses to call the tool.
- **Restart in the middle of a turn.** Only idle agents were resumed.
- **Questions and permission requests** from the fake agent, steering, modes, and the notice a parent gets when its
  child finishes (the proof passes `subscribe: false`).
- **Children in their own worktree workspace**, and reloading the plugin while an agent is open.
- **GitHub Actions, other Node versions, and any Paseo version but 0.22.4.**
- **The rejected options were read, not run**, except that `mock` was seen in the provider list. An own provider
  through `registerProvider` should work, going by the source.

## Recommendation

Use the scripted ACP agent. Register it through `config.json` by default, and through `runAcpProvider` where a test looks
at the chat. Keep `paseo-scripted-provider` out unless a test needs its streaming or permission cards. To keep it
working, run the proof's checks on every automatic Paseo update PR. The choice itself belongs to
[Which test proves what](https://github.com/slamdev/deliverer-paseo-plugin/issues/8).

[P]: https://github.com/getpaseo/paseo/tree/51e8c22bf26be3284fe4260394586329da7202a2
[mgr]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/agent/agent-manager.ts#L10365-L10421
[mcp]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/agent/runtime-mcp-config.ts#L34-L62
[acp]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/agent/providers/acp-agent.ts#L3705-L3714
[pp]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/agent/plugin-provider.ts#L2435-L2451
[claude]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/agent/providers/claude/agent.ts#L4894
[custom]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/docs/custom-providers.md?plain=1#L568
[docs-tools]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/public-docs/reference/plugins.md?plain=1#L2117
[cfg]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/config.ts#L710
[cfg585]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/config.ts#L585
[reg]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/agent/provider-registry.ts#L966
[mock]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/agent/providers/mock-load-test-agent.ts#L63
[slow]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/agent/providers/mock-slow-provider.ts#L20
