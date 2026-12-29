# Verifying a change

## The throwaway Paseo

A **throwaway Paseo** is a private Paseo of one worktree or one test run, deleted afterwards. It stands in for the
**live Paseo**, where the human's agents work. The commands below are those of `node dev/paseo.ts`, which lists them all
when called without one.

1. **`up --with fake`**, after `npm ci`. It loads the plugin from the worktree and prints the `url` and the folder
   `shots`. The parent of `shots` is the **state folder**, which holds all that this Paseo writes.
2. **Make a made-up project**, an empty Git repository in the state folder, and a workspace in it:

   ```sh
   project=<state folder>/projects/community-garden-planner
   git init --initial-branch work "$project"
   git -C "$project" config user.name "Fake agent"
   git -C "$project" config user.email "fake-agent@example.com"
   node dev/paseo.ts cli workspace create --isolation local --path "$project" --title "Water the beds"
   ```

   A run commits to the branch that is checked out, so it never goes into a workspace on this worktree. The identity is
   there because the throwaway has none of yours, nor your logins.

3. **`browser open <url>`**, then answer "Allow plugin in this app?" with Allow: until then the plugin's client part does
   not run. Every `browser open` is a fresh profile, so the question comes back.
4. **Edit, then `reload`.** It fails on build and load errors, but not on type errors. Errors of the client part are in
   `browser console`, those while it loads also under Settings, Plugins. `logs` has the server part's output.
5. **To try a run**, write the fake agent's [script file](testing.md#the-script-file) into the project. Choose the fake
   agent for the Default row under Settings, Plugins, deliverer. Then open the workspace, press Control+Shift+A for a new
   agent and send `/deliver <work>`.
6. **To try a restart of Paseo, `restart`.** Data and address stay, and an open page connects again by itself. Every turn
   that runs is cut off, and the script needs an entry for the message that continues it: the plugin's "A restart of
   Paseo cut off your last turn.", or Paseo's own "Resume working." after `restart --resume`.
7. **`down`**, once the [screenshots](#screenshots) are attached, because it deletes the whole state folder.

What surprises:

- **It stops by itself** an hour after your last command, and the next `up` starts empty.
- **`browser` runs in `shots`**, so relative file names, printed or passed, start there.
- **"The file of this run is damaged" in the Run tab**: the run is from before your change of the stored form. `down`
  and `up` start without it.

## With a real Claude

The fake agent follows a script, so only a real Claude shows whether an agent understands its texts and tools. Play a
whole run when the change touches any of these. [`whole-runs.md`](whole-runs.md) says which run, and how:

- an agent text, or a skill's text that one relies on
- an agent tool or a hook
- what a stage does, or the order of stages
- how cut-off agents go on after a restart
- Paseo's version, or a new Claude Code that changes `/code-review` or `/security-review`

## Screenshots

Every state that a visible change touches gets them, its loading, empty and error states included:

- **Two views per state**: wide in light (1440 × 900), and phone width in dark (390 × 844). All four combinations when
  colours or the theme change.
- **A "before"** only when something existing is restyled or visually repaired.
- **None on a Paseo update pull request**, also not from its run with a real Claude.

Take them in a throwaway Paseo, with made-up content only:

1. **Switch the view first**, with `browser resize` and `browser set-color-scheme`. That resets the panel's state, so
   repeat the clicks after it.
2. **Keep the machine's name out.** It shows on the New workspace screen, in Settings, and in the card that opens while
   the mouse rests on a workspace, as it does after you click one: `browser mousemove 640 0` closes that. At phone width
   it is also in the workspace's header, unless a project folder with a long name, like the one above, pushes it out.
3. **`browser screenshot --filename <name>.png`**, then look at the picture for both.
4. **Attach them** under a "Screenshots" heading: write the description to a file in `shots`, with each picture as
   `![<state>](./<name>.png)`, and pass it to `gh pr edit` with `--body-file`, and each picture with `--attach`. Without
   a body they land at the description's end.

A later push that changes the look replaces them.

## What the pull request says

Every description has all three:

- **What was run**, with its result.
- **What was not proven**: what no test and no try covered, and what only the human or a real release can show. The
  human accepts both with the merge.
- **The screenshots**, or "no visible change".

## Sharing it with the human

Share when a screenshot cannot settle whether a change is right: how something feels to use, or a risky change the human
should try before merging. Finish your own checks first, because the password then applies to your `browser` too.

`share` opens the running throwaway to the tailnet and prints a `page` and a `connect` line. Whoever has both has a shell
on this machine: they go to the human in your reply, and nowhere else. Tell the human:

- **In a browser**: open the `page` address, choose Direct connection, then URI, paste the whole `connect` line and
  press Connect. "Paste pairing link" does not work here. If the page asks for a password, the line came without its
  end: it is what follows `password=`.
- **In the phone's Paseo app**, with Tailscale on: Settings, Add host, Direct connection, then the same. Say that nobody
  has tried this way yet.
- **Then** answer "Allow plugin in this app?" with Allow.
- **It has the live Paseo's name** in the app, because both show the machine's name. The workspaces tell them apart.
  Remove it from the app's hosts afterwards.
- **It stops an hour after your last command**, whatever the human does in it. `up` starts the hour again.

When the password is lost, `share` again: it makes a new address and password and closes the old ones.

## Reading a failed CI run

`gh run view <run id> --log-failed` has the whole error for format, lint, types and unit tests. For an end-to-end test
it shows which one failed and what it expected. The rest is in an artifact, kept for a week:

1. **`gh run download <run id> --dir <empty folder>`** fetches the artifacts. A folder per failed test holds a
   screenshot of the last moment, the page as text in `error-context.md`, and the trace. Paseo's logs, with the plugin's
   server output in them, are in `paseo`, or in `paseo-e2e-<name>-<n>` for a test file with a Paseo of its own.
2. **`npx playwright trace open <trace.zip>`** unpacks a trace for the commands after it: `trace actions`,
   `trace console`, and `trace screenshot <action> -o <file>` for the page at that action. `trace snapshot` needs a
   browser that is not installed here. End with `trace close`.

`npm run check:e2e` on your own machine leaves the same files in `test-results`, until the next run.

What surprises:

- **No folder for a test, only `paseo`**: the plugin's server part did not load, so no test started. The error is in the
  log.
- **"has timed out" on `npm run check:e2e`**: the check hung and was stopped.
  - The logs are in a folder `paseo-dev-<12 hex digits>` for each Paseo that was still there. The folders under
    `projects` that its `daemon.log` names are called after the tests, which tells whose it is.
  - The test that was still running has only an unfinished trace, in the hidden folder `.playwright-artifacts-*/traces`.
    `trace open` takes the `.trace` file there that has no `recording` in its name, and `trace actions` then shows the
    hanging step as `running`.
- **No artifact**: an earlier step failed, Paseo itself did not start and its log is in the run's log, or the run was
  cancelled, normally by a newer push.
