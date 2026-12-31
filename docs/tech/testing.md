# Testing

A test checks what a person, an agent or Paseo can observe, at the fastest level that can show it. One that fails only
sometimes is a failure: find its cause, because nothing here or in CI retries it.

## Which tests a change must bring

| Change                                                                               | Test                                                     |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| Logic                                                                                | Unit                                                     |
| What a run does: which agents start, with what, what the Run tab is told             | Server                                                   |
| What a panel or settings screen shows or does, its loading and error states included | UI                                                       |
| A new connection to Paseo: a panel, a server call, an agent tool, a lifecycle hook   | One end-to-end test that it works; variations go lower   |
| A stage, or the order of stages                                                      | Server, and the [whole runs](#the-whole-runs) it touches |
| A bug fix                                                                            | One that fails without the fix, at the fastest level     |
| Something in `dev`                                                                   | See [Tests of `dev`](#tests-of-dev)                      |

Each level below ends with what it can't prove. What your change leaves unproven there goes to a higher level, to a try
in a throwaway Paseo, or into the pull request as not proven.

## Unit tests

They run the logic of `server`, `shared` and `dev` in Node. They don't prove that anything calls the function, or calls
it that way. A test of `fillIn` brings made-up texts. That each agent gets the real ones, filled in, is up to the server
tests.

### Tests of `dev`

Code in `dev` gets tests in two cases only:

- **A mistake would do harm where nobody looks**: it deletes something, lends a login, counts cost against a limit, or
  gives a verdict. That is a unit test, with made-up counterparts such as `tests/unit/made-up-github.ts`.
- **A mistake would look like one of the plugin**, as in the fake agents or a throwaway's folders. That is an end-to-end
  test.

Try everything else by hand and say so in the pull request. Every end-to-end run already proves the ordinary way through
`dev/paseo.ts`. No test starts the whole-run harness: a change to its presses, its restart or its calls to Claude takes
a real run, up to the stage it touches.

**The verdict of a whole run** is tested on two recorded runs in `tests/unit/recorded-evidence`. Each test changes one
thing in them and names the point or finding that follows. A new kind of evidence needs its fields in
`dev/whole-run/saved-evidence.ts`, a place in both recordings, and a test that its absence never gives "passed".

## Server tests

They load the real `index.server.ts` into a hand-written stand-in for Paseo, with a real Git repository. The test plays
everyone around the plugin (client part, Paseo, agents) and checks only what comes out: the agents created and with
what, what their tools answer, what the Run tab is sent.

### Writing one

Import `test` and `expect` from `tests/server/test.ts`:

```ts
test("Refine can ask for a skill", async ({ paseo, workspaceId }) => {
  await paseo.plugin.call(startRunRpc, { workspaceId, work: "Visitors book a table" });
  const refine = await paseo.waitForAgent("Refine");
  expect(await refine.callTool("deliverer_skill", { name: "tdd" })).toMatchObject({ text: expect.any(String) });
});
```

The comments in the code are the catalogue of what a test can play. Look there before you add anything:

- **`tests/server/test.ts`**: settings rows, reviewers, Git helpers, the fake clock `pass`.
- **`tests/server/stand-in/agents.ts`**: all that an agent, or the human in its chat, does.
- **`tests/server/stand-in/paseo.ts`**: workspaces, reload, restart, and what the outside does. A failure or a delay is
  a field of `Paseo`, set before the call.

What they don't tell at a glance:

- **Expecting that something does not happen** takes a wait longer than the plugin's own delay, a constant named `*_MS`
  in the `server` file that does it. Notifications are held back, those of a usage limit for minutes, and the plugin
  catches up in several steps after a start.
- **`pass` moves the date, and only timers that are set after its first call.** Call `pass(0)` before the plugin sets the
  one you mean.
- **Whose message it is** decides what the plugin does. `hear` comes from the human and `startTurn` from Paseo itself,
  unless given another account from `tests/server/stand-in/accounts.ts`.
- **How a turn ends**: `endTurn` calls the plugin's hook. After `close` and `restart`, no hook tells that the turn was
  cut off.
- **What an agent costs** is what the test last gave it with `tellCost`, the running total of its session. Until then
  its snapshots hold no usage, and again after `close` and `restart`, as in Paseo.
- **Claude's two reviewers** need a row whose provider is of Claude's type, `claude` in `test.ts`.
- **After `reloadPlugin()` or `restart()`**, subscriptions have ended, so watch anew.
- **An error that a hook throws** fails the test at its end. A test that causes one on purpose takes it out of
  `paseo.hookErrors`.
- **What a run remembers** shows in what it does after `reloadPlugin()`. Read or write its file only to test the format,
  a file that can't be read, or a state that no call leads to.
- **"The stand-in for Paseo has no …"**: the plugin uses a part of Paseo for the first time. Look up in Paseo's code
  (`node_modules/@getpaseo/server`) what the real one does, in which order and how it fails, then add that to the
  stand-in.

### Stored prompts

A first prompt is compared with its stored prompt in `tests/server/prompts`, which begins at the handoff suffix.
[One command](agent-texts.md#the-stored-prompts) generates them all. An ordinary test run writes none, and fails when
one is missing or out of date. A mistake in the wording is stored too, so review the wording in `agent-texts`.

- **Exactly one test writes each**, with `await expect(suffixOf(agent)).toMatchFileSnapshot("prompts/trim.txt")`. Its
  name contains "stored prompt", by which the command finds it.
- **Every other test reads it** with `storedPrompt("trim")`, and leaves those words out of its name: in the run that
  writes, it would still see the old file.

### What they can't prove

- **Paseo's behaviour**: that it calls a hook, accepts a create or keeps an agent hidden. The types keep only the
  stand-in's shape.
- **Time**: the stand-in answers at once, while a real create can take a minute. Messages and news can cross in Paseo
  within milliseconds, and a test plays only the one order it was written for.
- **An agent's decisions**: the test calls the tools, whether or not a model would.

## UI tests

They render a panel or settings screen in jsdom, with `react-native-web` for React Native and a made-up answer for the
server.

### Writing one

Render with `renderInPaseo` from `tests/ui/render.tsx`, never with Testing Library's own `render`: it fails the test on
text outside a `<Text>`, which crashes a phone and which neither a browser, the types nor lint notice. If such text
appears without a press, the test fails on whatever it was waiting for, and the reason is further down, under "Unhandled
Errors".

- **The answer** is a function of the call's name and input. A reply that breaks the contract reaches the panel as an
  error, as in Paseo. The input isn't checked, so assert it where it matters. `useSettings` calls `settings.<id>.read`
  and `settings.<id>.write`, so the answer plays the settings store too.
- **What the server pushes**, and a lost connection or a restart, comes from a `Subscriptions` in
  `tests/ui/subscriptions.ts`. Give the same one to `renderInPaseo` and to `loadClientPart`.
- **What the client entry adds to Paseo** (panels, slash commands, chat cards, badges) comes from `loadClientPart` in
  `tests/ui/client-part.tsx`, which runs the real `index.client.tsx`. What it adds to a message box shows in the
  `MessageBox` of `tests/ui/message-box.tsx`.
- **`useWorkspace`** finds only the names that the test puts in `workspaceNames`.
- **The on-screen keyboard and the place of the Run tab** come from `tests/ui/screen.ts`, because jsdom has neither.
  Make the `MadeUpKeyboard` and call `placeRunTab` before you render, and await `open` and `close`. `freeBelow` adds up
  only bottom paddings, so room left free in another way counts as none. An `onLayout` hears only of `giveHeight`.
- **A missing stand-in**: Paseo publishes its components and a few hooks as types without code. "Element type is
  invalid" means that a component is missing in `tests/ui/paseo-ui.tsx`, "is not a function" that a hook is missing in
  `tests/ui/paseo-client.ts`.
- **`@getpaseo/plugin/client/host`** is private to Paseo and may change in any release, so only the helpers in
  `tests/ui` import it, never a test.

### What they can't prove

- **Layout**: text that is cut off, covered or off the screen passes.
- **Paseo's real components**: a stand-in only takes the same props.
- **Phones**: apart from loose text, code that only a phone rejects passes. The made-up keyboard says where it is as
  React Native does on Android, but only a real one shows that the sheet meets it. Whether a tap on an option goes
  through a scroll view while the keyboard is open shows only there too, because react-native-web lets it through in any
  case. A UI test sees only whether the scroll view has the setting for it.
- **The server**: the real one may never send the made-up answer.

## End-to-end tests

They prove in a real Paseo, in headless Chrome, that a connection between the plugin and Paseo works. A run shares one
throwaway Paseo, the instance `e2e`, so two runs at once in one worktree stop each other.

### The whole runs

Four tests play a run from `/deliver` to its summary. What they share is in `play-run.ts`.

- **`briefing-run.spec.ts`**: the ordinary way, over a briefing to a merge on the human's answer and a rollout that
  arrives.
- **`map-run.spec.ts`**: over a map, and without a forge, so it ends at PR without Merge and Rollout.
- **`review-run.spec.ts`**: two rounds of Review, with Claude's two reviewers and a custom one. The PR is merged while
  Merge has a question round open, and Rollout still ends the run. The script decides who looks again, so this
  doesn't prove that an agent would.
- **`early-merge-run.spec.ts`**: the PR was merged before Merge started, which hands on to Rollout without a question.

### Writing one

Import `test` and `expect` from `tests/e2e/test.ts`. `page` is open in a fresh workspace of the test's own, on the
branch `work` of an empty Git repository, with the plugin allowed and its client part run.

- **Look in `runTab`**, not in the whole page, whose sidebar also shows the workspaces of other tests. Find what is
  outside the tab by its exact name.
- **Paseo, the plugin's server part and its settings are shared** with tests that run at the same time. The settings
  test changes the Default row's model, so rely on no model or mode of that row. A test that wants a refused start gives
  a reason of its own workspace, such as its branch.
- **A child agent must match a settings row**, or the plugin refuses it. Under Implement, Settle and Merge that is the
  Implementer row, model `small` and mode `auto`, which no test may change. Under Review, the row of a reviewer that is
  on fits too.
- **`testWithOwnPaseo`** gives a file its own Paseo, which costs seconds. Take it for notifications, `reloadPlugin`,
  `whilePluginIsOff` or `restartPaseo`, a second plugin, child agents that must match the Default row, and any run with
  Review. For that, pass `{ review: { custom: [] } }`, which switches Claude's two reviewers on.

Show that a new test is steady with `npm run check:e2e -- --repeat-each 20`, and that it passes one at a time after all
the others, as in CI, with `npm run check:e2e -- --workers 1`.

### The fake agents

Both really call tools, need no model and no login, and offer the models `large` and `small`, which change nothing.

- **The fake agent**, `dev/fake-agent.ts`, provider `fake`, stands in for any agent. Use it unless you need a reviewer.
- **The fake Claude**, `dev/fake-claude.ts`, provider `fake-claude`, is of Claude's type, which only Claude's two
  reviewers need. It also reports a cost, $0.25 more with each turn, which Paseo takes from no agent of the other kind.
  It plays only the steps `tool`, `shell`, `say` and `wait`. It can't be cancelled, and forgets what it saved when Paseo
  ends its process.

`runFakeAgent` starts one, waits for the end of its turn and returns what it said. `startFakeAgent` returns its id.

### The script file

An agent takes its steps from the script file of its project. A test writes that with `writeScript`:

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

- **The first entry whose `prompt` is contained in the agent's prompt** gives the steps of that turn, so a more specific
  entry comes first. The file is read anew for each prompt.
- **Every message is a prompt**, also Paseo's news that a child agent is done, as in the first entry above. News that
  arrives together is split, and each message finds its own entry.
- **A stage agent that ends its turn in prose** gets the plugin's reminder, so the script needs an entry for `REMINDER`
  from `tests/e2e/test.ts`.
- **A prompt that fits no entry is taken literally**, one step per line: `tools`, or a tool with its input, such as
  `inspect_workspace {"workspaceId": "wks_1"}`. Any other line fails the turn and is named in the error.
- **By hand**, write the same list to `.git/fake-agent/script.json`, only in a made-up project: all worktrees of a
  repository share that file.

The steps, whose types are in `dev/fake-script.ts`:

- **`{ tool, input }`** calls a tool and says the result. An error that the tool returns is a result too.
- **`{ tools: true }`** says the name of every tool that the agent is offered. To show that one is withheld, compare
  with an agent that has it, because the list can also be empty for another reason.
- **`{ shell: "git add ." }`** says what the command printed. An exit code other than 0 fails the turn.
- **`{ say: "Done" }`** says the text.
- **`{ wait: "build" }`** waits for `goOn(workspace, "build")`, or by hand for the file `.git/fake-agent/go/build`. From
  then on, no agent of the project waits for this name again.
- **`{ fail: "You have hit your limit" }`** fails the turn with this message.
- **`{ permission: "Push the branch" }`** shows a permission prompt, says `allowed` or `denied`, and goes on either way.

**`save`** on a `tool`, `shell` or `permission` step keeps its result for the same agent's later steps and turns, as
`{{name}}` or a field such as `{{child.workspaceId}}`. A result of the plugin's own tools is `{{name.0.text}}`. A name
or field that isn't there fails the turn.

### What they can't prove

- **Claude**: whether a model understands a tool's description and calls it, whether Claude asks for permission first,
  and what `/code-review` and `/security-review` do.
  [A run with a real Claude](whole-runs.md) shows that.
- **Phones, and notifications on a device**: Chrome runs the client part, and a stand-in takes the place of the
  browser's notifications.
- **Installing and updating**: the plugin runs from the worktree, not from a release.
- **Errors nobody looks at**: one after loading fails a test only where it changes what that test checks.
