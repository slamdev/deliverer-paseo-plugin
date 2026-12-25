# Testing

`npm run check` runs every test. None is retried, here or in CI: a test that fails only sometimes is a failure, and gets
fixed.

A test checks what a person, an agent or Paseo can observe, not how the code gets there. It sits at the fastest level
that can show the behaviour.

## Which tests a change must bring

- **Logic**: a unit test.
- **Anything a panel shows or does**: a UI test, including its loading and error states.
- **Each connection to Paseo** (a panel, a server call, an agent tool, a lifecycle hook): one end-to-end test that it
  works.
- **A bug fix**: a test that fails without the fix, at the fastest level that can show the bug.

There is no coverage percentage: it counts lines run, not behaviour proven.

## Unit tests

They run server and shared logic, and the logic of the dev tools, in Node. They prove nothing on screen, and nothing
about Paseo: the real caller of a function may never call it, or call it differently.

## UI tests

They render a panel in jsdom, with `react-native-web` in place of React Native and a hand-written answer in place of the
server. They prove what the panel shows for each answer and what a press does.

### Writing one

Render with `renderInPaseo` from `tests/ui/render.tsx`, never with Testing Library's own `render`: the helper is what
makes these tests worth more than a look at the page. `panelProps` beside it holds the props Paseo gives a panel.

- **The answer** is a function of the call's name and input. Paseo's real `useRpc` sits in front of it and checks the
  reply against the contract, so a reply that breaks it reaches the panel as an error, as in Paseo. The input is not
  checked.
- **Text outside a `<Text>`** fails the test, whenever it appears. React Native crashes on it, a browser shows it, and
  neither types nor lint notice. When it appears without a press, for example with a reply, the test fails on whatever
  it was waiting for, and the reason is further down in the output, under "Unhandled Errors".
- **Paseo's own components** are published as types without code. Each one the plugin uses needs a stand-in in
  `tests/ui/paseo-ui.tsx`. "Element type is invalid" means that one is missing.
- **Hooks other than `useRpc`** need more of Paseo around the panel, which the helper does not set up yet.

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
gets one, and its variations go into faster tests.

A run starts one throwaway Paseo for all its tests, the instance `e2e`, and deletes it at the end, also when a test
fails. It leaves an agent's own throwaway in the same worktree alone. Two runs at once in one worktree stop each other.

### Writing one

Import `test` and `expect` from `tests/e2e/test.ts`, not from Playwright. A test that uses `page` or `workspace` gets a
fresh workspace of its own, in an empty Git repository:

- **`page`** is open in that workspace. "Allow plugin in this app?" is answered, and the browser has run the plugin's
  client part, so whatever it adds is there or appears without a further wait.
- **`workspace`** holds the workspace's id, title and folder, for a test that also needs them outside the browser.

All tests of a run share the Paseo and the plugin's server part, and can run at the same time. So a test looks only at
its own workspace, and one that restarts Paseo or reloads the plugin starts its own.

`npm run check:e2e -- --repeat-each 20` shows whether a new test is steady.

### What they do not prove

- **Phones.** Chrome runs the plugin's client part through `react-native-web`. Code that only a phone rejects passes.
- **Real agents.** All agent providers are off.
- **Installing and updating.** The plugin runs from the worktree, not from a release.
- **Errors nobody looks at.** The loading test covers both parts of the plugin while they load. What goes wrong later
  fails a test only where it changes what that test checks.
