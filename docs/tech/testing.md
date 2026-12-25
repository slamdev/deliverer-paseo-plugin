# Testing

`npm run check` runs every test. None is retried, here or in CI: a test that fails only sometimes is a failure, and gets
fixed.

## End-to-end tests

They prove in a real Paseo, in headless Chrome, that a connection between the plugin and Paseo works. Each connection
gets one: a panel, a server call, an agent tool, a lifecycle hook. Variations go into faster tests.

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
