# Testing

`npm run check` runs every test. None is retried, here or in CI: a test that fails only sometimes is a failure, and gets
fixed.

A test checks what a person, an agent or Paseo can observe, not how the code gets there. It sits at the fastest level
that can show the behaviour.

## Which tests a change must bring

- **Logic**: a unit test.
- **What a run does** (which agents start, with what, and what the Run tab is told): a server test.
- **Anything a panel shows or does**: a UI test, including its loading and error states.
- **Each connection to Paseo** (a panel, a server call, an agent tool, a lifecycle hook): one end-to-end test that it
  works.
- **A bug fix**: a test that fails without the fix, at the fastest level that can show the bug.

There is no coverage percentage: it counts lines run, not behaviour proven.

## Unit tests

They run server and shared logic in Node. They prove nothing on screen, and nothing about Paseo: the real caller of a
function may never call it, or call it differently. Some look at the tried skills that the plugin really ships. One of
them fails when a skill no longer has a sentence that a handoff suffix in `agent-texts/stages` quotes. It covers every
stage by itself, and takes all words in quotation marks for a quote, except those it lists. A stage without a skill may
quote nothing. Another one checks that the first prompt of each stage begins with the text of its skill, which the stored
prompts of the server tests leave out. Others read made-up skills, with the reader that both the bundling script and the
server part use.

That each agent gets the plugin's texts meant for it, filled in, is proven by the server tests. That the wording is right is
not. They run on the files in `agent-texts` as they are at the start of the test run. A unit test of `fillIn` in
`server/agent-texts.ts`, which fills in such a text, brings made-up texts, and covers the errors that the server part
never brings about.

Of `dev`, they run what could do harm where nobody looks: the sync logic of `dev/sync-paseo.ts`, the clearing of the whole
test repository in `dev/test-repo.ts` and of one run in `dev/whole-run/clearing.ts`, both against a made-up GitHub, the
lent login of `dev/github-login.ts` against a made-up `gh`, the check in `dev/made-up-human.ts` of what Claude answers to
a question round, with the rounds of two recorded runs, the counting of what a run costs in `dev/whole-run/cost.ts`,
which its limit relies on, what `dev/whole-run/look-at-files.ts` finds changed in the plugin's worktree, and the verdict of
`dev/whole-run/verdict.ts` on a whole run, with the evidence of two later ones, and on both works side by side.

The verdict's tests change one thing at a time in that evidence, `tests/unit/recorded-evidence`, and name the point that
then fails or is not seen, or the finding that then appears. A new kind of evidence gets its fields in
`dev/whole-run/saved-evidence.ts`, a place in both recordings, and a test that its absence never gives "passed".

The fake agent and the fake Claude have end-to-end tests, because a mistake in them would look like one of the plugin. So
has the place of a throwaway's temporary and home folders, because an agent's command that reaches the plugin's worktree
from there goes unnoticed. The rest of `dev` gets no tests of its own. Every end-to-end run starts and deletes its Paseo through `dev/paseo.ts`, and so proves it. A
change to what no run uses, such as `share` or the stop after an idle hour, is tried by hand and reported in the pull
request. The rest of the whole-run harness, such as its presses, its restart and its calls to Claude, is proven only by a
real run up to the stage that the change touches. No test starts the harness.

## Server tests

They load the plugin's real server entry, `index.server.ts`, into a hand-written stand-in for Paseo, with a temporary data
folder and a temporary Git repository. A test plays everyone around the plugin: the client part that calls it, Paseo and
the agents. It checks only what comes out: the agents that were created and with what, what their tools answer, and
what the Run tab is sent. They prove what a run does in each situation, in milliseconds.

### Writing one

Import `test` and `expect` from `tests/server/test.ts`, not from Vitest. `paseo` is the stand-in with the plugin running
and the Default row set, `workspaceId` a workspace on a Git branch:

```ts
test("Refine can ask for a skill", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work: "Visitors book a table" });
  const refine = await paseo.waitForAgent("Refine");
  expect(await refine.callTool("deliverer_skill", { name: "tdd" })).toMatchObject({ text: expect.any(String) });
});
```

- **`paseo.plugin.call`** plays a call of the client part, and **`paseo.plugin.watch`** a subscription, whose `events`
  hold everything it was sent. Both check input and output against the contract, as Paseo does.
- **`paseo.waitForAgent`** waits for the newest agent with that title: the plugin starts agents without letting its caller
  wait. `created` on the agent holds what the plugin passed to Paseo, and `messages` what it sent afterwards. `callTool`
  calls a tool that the agent was offered, and `startTurn` and `endTurn` tell the plugin of its turns. `askPermission`
  returns what the plugin answers to a permission prompt, which stays open until `allow` if the plugin leaves it to the
  human.
- **What an agent's state depends on**: `waitFor` says how many child agents, background commands, watched pull requests
  and subagents of its provider it waits for after its turn. `hear` is a message that the human types in its chat,
  `archive` and `unarchive` what they do to it there. `isInTurn` says whether it works or was stopped. `close` ends its
  program in the middle of whatever it does, which no hook tells of as the end of a turn.
- **A message that waits for the end of a turn**: `queueUp` is one that the human writes. `startTurn` hands on what waits,
  in Paseo's order: the turn begins first, and only then do the messages leave the queue. `sendNow` puts one into the
  running turn, of which no hook tells, and `unqueue` is the human taking one back. `holdQueue` and `paseo.cannotOpen`
  play a queue that Paseo holds back until somebody sends the agent something else.
- **What an agent's chat shows**: the messages it got, and a line of its own for each turn unless `isSilent` is set. The
  plugin reads there what an agent that was cut off had taken in. `say` adds another line.
- **Whose message it is**: the hooks of a message, and of the turn that it starts, name the sender's account, as in Paseo.
  The accounts are in `tests/server/stand-in/accounts.ts`. `hear` is the human's unless `from` names another one, such as
  `pluginAccount("other")` for a message of another plugin. `startTurn` is Paseo's own news unless it is given an
  account. `paseo.apiOf(human)` is the client that a plugin's client part sends with.
- **`createChild`** on an agent plays Paseo's tool `create_agent`: it returns the child agent, or rejects with the text
  that the tool answers when the plugin refuses it. **`createWorkspace`** plays `create_workspace`: a real Git worktree
  on a new branch.
- **`paseo.archiveWorkspace`** archives a workspace as Paseo does: it asks the plugin, refuses while an agent runs or a
  file is uncommitted, archives its agents, whose turns end without a word, and has Git delete a worktree's folder.
  Child agents in other workspaces go on. With `force` it plays a human who archives in spite of the warnings. The
  plugin itself must never force one, so the stand-in throws when it does. **`paseo.restoreWorkspace`** brings a
  workspace back with its agents.
- **What the outside does**, such as a provider that can't start or a message that takes long, is a field of the class
  `Paseo` in `tests/server/stand-in/paseo.ts`, to set before the call. Two of them are functions that Paseo calls at that
  moment, for what comes in between or breaks off there.
- **An error that a hook of the plugin throws** fails the test at its end, because Paseo only logs it. A test that brings
  one about on purpose takes it out of `paseo.hookErrors`.
- **`paseo.notifications`** holds what called the human. The plugin holds each back for a moment, so a test that expects
  none has to wait longer than that. That of a usage limit, a turn that fails with the code `rate_limit`, waits two
  minutes, which `pass` lets go by on a fake clock.
- **`fake` and `claude`** beside `test` are settings rows. `claude` names a provider that extends Claude, as a second
  account does. Only Claude's two reviewers need that type. **`bothOn()`** as the second argument of `settings` switches
  both on with that row, or with the one it is given, and Review then runs. `bothOff()` keeps their rows.
- **`customReviewer()`** beside `test` is a custom reviewer that is on, with a row of the fake agent. What it is given
  replaces its name, prompt or anything else. It goes into the list `custom` of the same argument:
  `settings({ default: fake }, { ...bothOff(), custom: [customReviewer({ name: "Wording" })] })`. Two with the same name
  each need an `id`.
- **`git`** beside `test` runs Git in the workspace's folder, which starts on the branch `newsletter`.
- **`paseo.reloadPlugin()`** stops the plugin and loads it again on the same data folder. Subscriptions end with it, so a
  test watches anew. What is done in its first argument happens without the plugin, and in its second one between the
  plugin's start and the first hook that Paseo calls.
- **`paseo.restart()`** restarts Paseo itself: every agent is closed, and no hook tells of a turn that this cuts off. If
  `config.resumeOnStartup` was set when it stopped, Paseo then continues those agents, which their `resumed` counts.
  Pull requests are watched again only after that. The plugin catches up in two
  steps, the second one half a second after its start, so a test waits longer than that for what must not happen. It
  looks once more after 60 seconds for agents whose turn was cut off, and after 130 for those whose first turn never
  began, and writes to them itself. A test lets that time go by with `pass`, on a fake clock.
- **"The stand-in for Paseo has no …"** means that the plugin uses a part of Paseo for the first time. Add it in
  `tests/server/stand-in`, after looking up in Paseo's code what the real one does, in which order, and how it fails.
  Its types are Paseo's published ones, so an update that changes them fails `npm run check:types`.
- **A first prompt** is compared with its **stored prompt**, a file in `tests/server/prompts`. It holds only the plugin's own
  part, from the beginning of the handoff suffix on, which `suffixOf(agent)` gives.

**The stored prompts are generated.** They are file snapshots of Vitest, and
[one command](agent-texts.md#the-stored-prompts) writes them anew. They prove how a prompt is put together. A mistake in
the wording is stored with it, so that is reviewed in `agent-texts`. When one is out of date or missing, the tests fail and
write nothing, because `update` in `vitest.config.ts` is `none`.

- **One test writes each**, with `await expect(suffixOf(agent)).toMatchFileSnapshot("prompts/trim.txt")`. Its name has the
  words "stored prompt", by which the command finds it.
- **Every other test that compares with one reads it**, with `storedPrompt("trim")`, and has a name without those words:
  Vitest writes a file only after the tests, so a reader still finds the old one in the run that writes it.

What a run remembers shows in what it does after `reloadPlugin()`, so a test doesn't read its file. The exceptions are
the tests of the file's format and of files that cannot be read, those that give a stage several agents by writing
them into it, and those that take a stage's agent out of it, for a run from before that stage.

### What they do not prove

- **Paseo.** The types keep the stand-in's shape, not its behaviour. That Paseo really calls a hook, accepts a
  create or keeps an agent hidden takes an end-to-end test.
- **Time.** The stand-in answers at once. In Paseo a create returns only when the agent's first turn has begun, which can take
  a minute. News that wakes an agent and a message of the human can also cross within milliseconds. A server test plays
  one such order at a time (`meanwhile` of `hear`), and which ones happen only shows in a real Paseo.
- **An agent's own decisions.** The test calls the tools, whether or not a model would.

## UI tests

They render a panel in jsdom, with `react-native-web` in place of React Native and a hand-written answer in place of the
server. They prove what the panel shows for each answer and what a press does. "Panel" here includes a settings screen.

### Writing one

Render with `renderInPaseo` from `tests/ui/render.tsx`, never with Testing Library's own `render`: the helper is what
makes these tests worth more than a look at the page. `panelProps` and `surfaceProps` beside it hold the props Paseo gives
a panel and a settings screen. `OpenPanel` puts a panel in a tab that remembers its state, as Paseo's do.

- **The answer** is a function of the call's name and input. Paseo's real `useRpc` sits in front of it and checks the
  reply against the contract, so a reply that breaks it reaches the panel as an error, as in Paseo. The input is not
  checked.
- **Text outside a `<Text>`** fails the test, whenever it appears. React Native crashes on it, a browser shows it, and
  neither types nor lint notice. When it appears without a press, for example with a reply, the test fails on whatever
  it was waiting for, and the reason is further down in the output, under "Unhandled Errors".
- **Paseo's own components** are published as types without code. Each one the plugin uses needs a stand-in in
  `tests/ui/paseo-ui.tsx`. "Element type is invalid" means that one is missing.
- **`usePaseo`** gives what the test passes as the third argument, which holds only the parts of Paseo's client that the
  plugin uses. A new part is added to the type there.
- **`useSettings`** is one of the hooks that the published package declares without code. Its stand-in in
  `tests/ui/paseo-client.ts` makes the calls that Paseo's own makes, `settings.<id>.read` and `settings.<id>.write`, so the
  answer plays the store too. "is not a function" means that another such hook is missing there.
- **What the server pushes** comes from a `Subscriptions` in `tests/ui/subscriptions.ts`. A test gives the same one to
  `renderInPaseo`, as the fourth argument, and to `loadClientPart`.
  `send` gives a contract's event to every open subscription, and to later ones as their first. `fail` ends them with an
  error. As in Paseo, an event that breaks the contract ends the subscription too. `stopPlugin` and then `reconnect` play
  a restart of Paseo: what was open ends, what is new is refused, and then the page is connected again.
  After `loseConnection`, what is opened hears of no connection until `reconnect`.
- **What the client entry adds to Paseo**, such as a panel, a slash command or a card in the chat, comes from
  `loadClientPart` in `tests/ui/client-part.tsx`, which runs the real `index.client.tsx`. `submit` beside it types a
  command. What the entry itself subscribes to, for the badges and for the run that the Run tab and the cards show, comes
  from the `Subscriptions` that it is given.
- **`useWorkspace`** finds the workspaces that the test has put in `workspaceNames` from `tests/ui/render.tsx`, and only
  their names. Hooks for other parts of Paseo's state need more there.

The helper imports `@getpaseo/plugin/client/host`, which Paseo calls private and may change in any release. Keep that
import in this one file.

### What they do not prove

- **Layout.** jsdom has none: text that is cut off, covered or off the screen passes.
- **Paseo's real components.** A stand-in only takes the same props. How the real one looks and behaves shows in a
  throwaway Paseo.
- **Phones.** Apart from loose text, code that only a phone rejects passes.
- **The server.** The answer is made up, and the real one may never send it.

## End-to-end tests

They prove in a real Paseo, in headless Chrome, that a connection between the plugin and Paseo works. Each connection
gets one, and its variations go into faster tests. Besides, four tests play whole runs, from `/deliver` to the finished
run's summary. Each stands for one way through Ship, and a change of the stages goes into them:

- **`briefing-run.spec.ts`**: Refine ends in a briefing. Ship takes the ordinary way: a question round, an early comment
  that an implementer fixes meanwhile, a new round, and the merge on the human's answer.
- **`review-run.spec.ts`** hurries to Review and plays two rounds of it. Claude's two reviewers and a custom one, which
  has a settings row that nothing else has, start the first round together, and the code review alone the second. The
  script says who looks again, so the run doesn't prove that a Review agent would choose the same. The PR is merged
  during Ship, with a round open and an implementer at work. No real PR is watched, so the end of another implementer
  stands for that news.
- **`map-run.spec.ts`**: Refine ends in a map. This is the run without a forge: it hands on a branch from Implement on
  and ends at PR, without Ship.
- **`early-merge-run.spec.ts`** is set by hand up to PR. The PR was merged before Ship started, so Ship reports at once.

Each has a script of its own, and what they share, the agents' steps and what the human does, is in `play-run.ts`.

A run starts one throwaway Paseo for all its tests, the instance `e2e`, and deletes it at the end, also when a test
fails. It leaves an agent's own throwaway in the same worktree alone. Two runs at once in one worktree stop each other.

### Writing one

Import `test` and `expect` from `tests/e2e/test.ts`, not from Playwright. A test that uses `page` or `workspace` gets a
fresh workspace of its own, in an empty Git repository on the branch `work`:

- **`page`** is open in that workspace. "Allow plugin in this app?" is answered, and the browser has run the plugin's
  client part, so whatever it adds is there or appears without a further wait.
- **`runTab`** is the Run tab on that page. Look for its contents there and not in the whole page, whose sidebar shows
  the other tests' workspaces too. What isn't in the tab is found by its exact name.
- **`workspace`** holds the workspace's id, title and folder, for a test that also needs them outside the browser.

All tests of a run share the Paseo and the plugin's server part, and can run at the same time. So a test looks only at
its own workspace, and one that restarts Paseo or reloads the plugin starts its own. The plugin's settings are shared too.
The run begins with the Default row set to the fake agent, so that `/deliver` works, and the settings test changes its
model at some point: a test must not count on a particular model or mode, and never make the settings such that a start
is refused. A test that wants one brings about a reason of its own workspace, such as its branch. The Implementer row
has the model `small` and the mode `auto`, and no test changes it, because a child agent under Implement, Settle or
Ship must be created with exactly that. One under Review must match the row of a reviewer that was on when that
Review started, or the Implementer row. The Review row is that of its agent alone.

**`testWithOwnPaseo`** gives the tests of one file a Paseo of their own, which costs about five seconds. Notifications
need it: Paseo shows one only on the device that was used last, and drops those of a plugin that sends too many. So does
a test that calls `reloadPlugin` or `restartPaseo`, and one whose Refine starts child agents, which have to match the
Default row. A run with Review needs it too, because the reviewers are among the shared settings: with
`{ review: { custom: [] } }` as the second argument Claude's two are on, both with the fake Claude, and so are the custom
ones in that list. The Review agent has the Default row.

**The second plugin**, in `tests/e2e/second-plugin`, stands for any other plugin that writes to the agents of a run. From
inside its hook, it tells every agent whose turn failed to continue. `other-plugins.spec.ts` installs it in a Paseo of its
own, because it would do so in every other test too.

`runFakeAgent` starts the fake agent in a workspace, waits for the end of its turn and returns what it said. It throws
when the turn failed. `startFakeAgent` returns the agent's id instead, and with `--no-wait` it doesn't wait. An agent
that the test doesn't start itself follows a script, as described below.

`npm run check:e2e -- --repeat-each 20` shows whether a new test is steady, and `-- --workers 1` whether it also passes
after all the others, one at a time as in CI.

### The fake agent

The **fake agent**, `dev/fake-agent.ts`, is a scripted agent that stands in for Claude and really calls tools, with no
model and no credential. Paseo starts it as a provider of its own configuration, over the Agent Client Protocol, so the
plugin does not know about it. All other providers stay off.

A prompt is its script, one step per line:

- **`inspect_workspace {"workspaceId": "wks_1"}`** calls that tool with that input, and the agent says the result. A
  tool's own error is a result too. A tool that it is not offered, or a line it cannot read, fails the turn.
- **`tools`** makes it say the name of every tool it is offered. This shows from the agent's side which agent gets a
  tool. Compare two agents, because a list that is empty for another reason also lacks the tool.

It gets its tools as other ACP agents do: Paseo hands it the address and token of Paseo's MCP server, which serves
Paseo's own tools and the plugin's together. It asks for them anew in each turn.

It offers the models `large`, its default, and `small`, and the modes `default` and `auto`. They change nothing in what
it does. A throwaway that ran before a change of these keeps showing the old ones until `down`.

### The fake Claude

Of all agents, only Claude's two reviewers need a provider of Claude's type. The **fake Claude**, `dev/fake-claude.ts`,
is one: a provider that extends `claude`, so that Paseo runs it as Claude, with this program in place of Claude Code. It
needs no login either, so a throwaway with it can be shared. Every end-to-end Paseo has it as `fake-claude`, with the
models `large` and `small` and Claude's own modes, and `up --with fake-claude` switches it on in a throwaway.

It follows the same script file, but plays only what Review's agent and its reviewers use: the steps `tool`, `shell`, `say`
and `wait`, with `save`. Any other step fails the turn. It can't be cancelled, and forgets what it saved when Paseo ends
its process, so use the fake agent for permission prompts, stops and restarts.

It speaks the part of Claude Code's own protocol that Paseo needs: it tells its models, answers each prompt
with a start, messages and a result, and calls Paseo's tools and the plugin's through the same pipe, as Claude does. Paseo
sends it a message at once, also in the middle of a turn, and it plays that one after the turn.

`startFakeAgent` and `runFakeAgent` start it with `"--provider", "fake-claude"` as their last arguments.

### The script file

An agent whose prompt a test doesn't control, such as one that starts with a skill's text, takes its steps from a script
file. A test writes it with `writeScript`:

```ts
writeScript(workspace, [
  { prompt: 'source-agent-title="Login" event="finished"', steps: [{ say: "The login is built" }] },
  {
    prompt: "Implement the spec",
    steps: [
      {
        tool: "create_workspace",
        input: { isolation: "worktree", baseBranch: "refs/heads/work", background: true },
        save: "child",
      },
      {
        tool: "create_agent",
        input: {
          title: "Login",
          provider: "fake/small",
          settings: { modeId: "auto" },
          workspaceId: "{{child.workspaceId}}",
          initialPrompt: "Build the login",
        },
      },
    ],
  },
  { prompt: "Build the login", steps: [{ wait: "build" }, { shell: "echo login > login.txt" }] },
]);
```

- **The first entry whose `prompt` is contained in the agent's prompt** gives the steps of that turn. A prompt that none
  fits is taken literally, as above, which mostly fails the turn and names the line. Every message is a prompt: also the
  one Paseo wakes an agent with when its child agent is done, whose end is in the first entry above. When several are
  done at about the same time, they arrive in one prompt, and each message finds its own entry.
- **It belongs to the test's project.** The file is `.git/fake-agent/script.json`, so it is never an uncommitted file,
  every worktree of the project follows it, and tests that run at the same time don't see each other's. By hand, write it
  there yourself, and only in a made-up project: this repository's `.git` is shared by all its worktrees.
- **It is read anew for each prompt**, so a test can replace it in the middle.
- **A stage agent that ends its turn in prose** gets the plugin's reminder as its next prompt. The script then needs an
  entry for `REMINDER` from `tests/e2e/test.ts`.

The steps:

- **`{ tool, input }`** calls the tool and says the result, as above.
- **`{ tools: true }`** says the name of every tool it is offered.
- **`{ shell: "git add ." }`** runs the command with `sh` in its working folder and says what it printed. An exit code
  other than 0 fails the turn.
- **`{ say: "Done" }`** says the text.
- **`{ wait: "build" }`** waits until the test calls `goOn(workspace, "build")`, or by hand until
  `.git/fake-agent/go/build` exists. After that no agent of the project waits for this name again.
- **`{ fail: "You have hit your limit" }`** fails the turn with this message.
- **`{ permission: "Push the branch" }`** shows a permission prompt with this title, says `allowed` or `denied`, and
  goes on in both cases.

**Cancelling the turn** ends any step, also a command and everything it started, and the steps after it are not played.

**`save` keeps the result** of a `tool`, `shell` or `permission` step under a name. Any text in a later step can use it
as `{{name}}`, or one field of it as `{{child.workspaceId}}`. "Later" includes the agent's later turns, also after a
restart of Paseo, but not other agents. Results of Paseo's own tools have fields. One of the plugin's tools gives
`{{name.0.text}}`. A name or field that isn't there fails the turn.

### What they do not prove

- **Notifications on a device.** The test puts a stand-in in the place of the browser's own, and presses that.
- **Phones.** Chrome runs the plugin's client part through `react-native-web`. Code that only a phone rejects passes.
- **Claude.** The plugin's hook and tool run as they would for Claude, but Paseo hands Claude its tools another way than
  the fake agent, in its own process instead of over HTTP. Only the fake Claude gets them like that. Neither shows whether
  a model understands the tool's description and decides to call it, whether Claude asks for permission first, or what
  `/code-review` and `/security-review` do. Neither has a question tool of its own that the plugin could decline. A run
  with a real Claude, as in `verifying-changes.md`, shows what it does.
- **Installing and updating.** The plugin runs from the worktree, not from a release.
- **Errors nobody looks at.** The loading test covers both parts of the plugin while they load. What goes wrong later
  fails a test only where it changes what that test checks.
