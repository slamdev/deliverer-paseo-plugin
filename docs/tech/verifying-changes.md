# Verifying a change

## The throwaway Paseo

A **throwaway Paseo** is a private, isolated Paseo started for one worktree or one test run, and deleted afterwards. It
stands in for the **live Paseo**, where the human's agents work. `node dev/paseo.ts` runs it and lists its commands.

1. **`up`**, after `npm ci`. The plugin runs from the worktree itself, so there is nothing to build or copy: `up` and
   `reload` bundle the tried skills themselves.
2. **`cli workspace create --isolation local --path . --title "Made-up work"`**. A new Paseo has no workspace, and most
   of what a plugin adds shows only inside one.
3. **`browser open <url>`** with the URL from `up`. Answer "Allow plugin in this app?" with Allow: until then the
   plugin's client part does not run. Each `browser open` starts a fresh profile, so the question comes back.
4. **Edit, then `reload`.** It fails on build and load errors. It does not catch type errors, which `npm run check`
   does. An error in the client part is in `browser console`, and one while it loads also under Settings, Plugins;
   `logs` holds the server part's output.
5. **To try what an agent does, switch on the fake agent with `up --with fake`**, on a running Paseo too. The agents of a
   run follow a script file, which `testing.md` describes. Then choose the fake agent for the Default row in the
   plugin's settings, and type `/deliver simple <work>` in a new agent's message box. The workspace must not be on
   `main` or `master`.
6. **To try what a restart of Paseo does, `restart`.** It keeps the address and all data, so an open page connects again
   by itself, and the Run tab and the badges go on from there. It cuts off every turn that runs. The plugin then
   continues those agents, or with `restart --resume` Paseo does, as with its own setting `agents.resumeOnStartup`.
7. **`down`**, once the screenshots you want to keep are attached: it deletes them with everything else.

What surprises:

- **The live Paseo's `PASEO_*` variables** are in every agent's shell, and a bare `paseo` command follows them to the
  live Paseo. `cli` drops them, so reach the throwaway through `cli` alone.
- **It has a home folder of its own**, without your logins, Git identity or settings. All agent providers are
  off, except those switched on with `up --with`, which stay on until `down`. Two logins can be lent to it, each only
  through its switch: Claude's, as "The first-stage check" describes, and GitHub's, as "A whole run with a real Claude"
  does.
- **"The file of this run is damaged" in the Run tab**: a throwaway can still hold a run from before a change of the
  stored form. `down` and `up` start without it.
- **`browser` runs in the screenshot folder** that `up` prints. The file names it prints, and relative ones you pass,
  are relative to that folder.
- **It stops by itself** after an hour without a command, when the worktree is deleted, and when its Paseo workspace is
  archived. After the hour its files stay until the next `up`, which starts empty.
- **Its temporary files** go through a short link, `/tmp/paseo-dev-*`, because the path of a socket has to be short. The
  files themselves are in the state folder, `.paseo-dev`.
- **A second one in the same worktree**, such as a test run's, takes `--instance <name>` before the command. Each has
  its own state, so neither reuses or stops the other.

## The first-stage check

A real Claude does the first stage of a run in a made-up project that keeps its issues as files. A pull request that
changes an agent tool, an agent hook or the Paseo version needs it. Paseo hands Claude its tools another way than the
fake agent, and only a model shows whether the tools and the handoff suffix are understood. CI never runs it, because it
needs a login and costs about five minutes of a small model.

1. **`up --with claude`**.
2. **Make the project**, on a branch that is not the default one, with a tracker doc and a cheap model in the Default
   row:

   ```sh
   project="$PWD/.paseo-dev/default/home/projects/plant-care" && mkdir -p "$project/docs/agents"
   cp vendor/skills/skills/engineering/setup-matt-pocock-skills/issue-tracker-local.md \
     "$project/docs/agents/issue-tracker.md"
   echo 'Issues are Markdown files, as `docs/agents/issue-tracker.md` describes.' > "$project/CLAUDE.md"
   echo '`plant-care add <name> <days>`, `water <name>`, `list` and `due` say which plants need water.' \
     > "$project/README.md"
   git init --initial-branch rooms "$project"
   git -C "$project" config user.name "Throwaway Paseo"
   git -C "$project" config user.email throwaway@example.com
   git -C "$project" add . && git -C "$project" commit --message "Start"
   node dev/paseo.ts cli workspace create --isolation local --path "$project" --title "Plants"

   settings=.paseo-dev/default/paseo/plugin-settings/deliverer && mkdir -p "$settings"
   row='{"provider":"claude","model":"claude-haiku-5-5","thinking":null,"mode":"auto"}'
   echo "{\"version\":1,\"values\":{\"rows\":{\"default\":$row}}}" > "$settings/settings.json"
   ```

3. **Submit the Simple work** from [the sheet](whole-run-sheet.md) in a new agent's message box, and answer Refine's
   questions in the Run tab from there. Approve the briefing.
4. **It has passed when Spec starts by itself**: the Run tab moves on to Spec's chat, whose card names the briefing. The
   briefing is committed and holds your answers, and nothing but plans was written.
5. **`down`**, straight after that: until then the throwaway can use the login, and Spec goes on working.

Report in the pull request: whether it passed, how many question rounds there were, every permission prompt, refused
report and question outside the question sheet, the permission mode, the model, and the versions of Paseo and Claude
Code. If the change is to a tool or a hook that this stage does not use, also have an agent use that, and show the
result.

A change to a handoff suffix, or to a skill's text where a suffix relies on it, needs the same for every stage whose text
changed, each until the next stage starts.

What surprises:

- **It uses the login this machine already has**, that of the user who runs it. `dev/claude-agent.ts` reads it each time
  Claude starts, and passes on the access token alone, in the environment of that one process. It is written nowhere.
- **Never copy the login file or point `CLAUDE_CONFIG_DIR` at the real folder.** A refresh token works once, so a copy
  that renews itself signs out every other Claude on the machine. The real folder would bring the human's instructions,
  hooks and MCP servers in, and keep the transcript after `down`.
- **"The Claude login needs renewing"**: the access token lasts hours, and the throwaway cannot renew it. Any Claude
  agent of the live Paseo does so when it next works.
- **`cli ls` leaves out the agents of a run**, because they are hidden. `--background` shows them, `cli logs <agent>`
  what one did, and why it is in the status `error`.
- **A permission prompt** shows in the chat. `cli permit ls --json` names its tool too. In "Always Ask" there is one
  before every call, also of the plugin's own tools, and in Auto there was none.
- **This Claude reads no `CLAUDE.md`**, not even this repository's, and has no claude.ai connectors. "Bypass" is listed
  but not available, because Claude Code refuses it to root.
- **The login is only looked for in `~/.claude/.credentials.json`**, where Claude Code keeps it on Linux.

## A whole run with a real Claude

A run needs more than the first-stage check: a GitHub login, a repository it may fill with issues and pull requests, and
someone who answers. All three are ready. A whole run costs dollars and up to an hour, so it is started only where a
ticket asks for one, and stopped and reported at $15 or after one hour.

1. **`node dev/test-repo.ts clear`** removes what the last run left.
2. **`up --with claude --github`**. The second switch lends the throwaway your GitHub login. It works on a running Paseo
   too.
3. **Clone the test repository into the throwaway's home**, so that `down` deletes it, and give the run a workspace on a
   branch of its own:

   ```sh
   projects="$PWD/.paseo-dev/default/home/projects" && mkdir -p "$projects"
   node dev/paseo.ts cli clone slamdev/deliverer-paseo-plugin-test --protocol https --dir "$projects"
   node dev/paseo.ts cli workspace create --isolation worktree --path "$projects/deliverer-paseo-plugin-test" \
     --title "Rooms" --new-branch rooms
   ```

4. **Play the human** from [the sheet](whole-run-sheet.md): it holds the work to submit for each route, and the answers.
5. **`down`**, straight after the run. The issues and the pull request stay on GitHub for the human to read, until the
   next run clears them. Never merge the pull request.

### The test repository

[`slamdev/deliverer-paseo-plugin-test`](https://github.com/slamdev/deliverer-paseo-plugin-test) is private and permanent.
It holds `plant-care`, a small made-up command-line tool, with a tracker doc for GitHub issues and the labels it names.
Its `CLAUDE.md` asks for green checks before a pull request is marked ready, and its check takes about a minute, most of
it a `sleep`, so that an agent really has to wait.

`node dev/test-repo.ts clear` deletes every issue and every branch but `main`, and closes the open pull requests, which
GitHub cannot delete. It has no option for another repository. Two whole runs cannot share the repository: the clearing
before the second would take the issues of the first.

### What surprises

- **The GitHub login reaches all your repositories**, not only the test repository. Claude's commands can use it and
  could print it, so submit only the work on the sheet, and run `down` straight after.
- **`gh` in the throwaway is `dev/github-login.ts`**. It reads your login each time and passes the access token alone to
  the real `gh`, in the environment of that one process. Git asks this `gh` for the token too. It is written nowhere.
- **"HTTP 401" or "Bad credentials"**: the access token lasts hours, and the throwaway never renews it, because a renewal
  that is killed halfway signs you out everywhere. Any `gh` command outside the throwaway renews it, and the next command
  inside picks it up.
- **Commits are by "Throwaway Paseo"**, a made-up Git identity that comes with the switch. Issues and pull requests are
  by you.
- **Claude does not load the test repository's `CLAUDE.md` by itself**, as in the first-stage check. An agent of a run
  meets it when it looks up the tracker doc there.

## Sharing it with the human

Share when a screenshot cannot settle whether a change is right: how something feels to use, or a risky change the human
should try before merging. Finish your own checks first, because the password applies to your `browser` too.

`share` opens the running throwaway to the tailnet, next to its own URL, and keeps its workspaces and its plugin. The
password is needed because every machine on the tailnet can reach the address, and an open Paseo is a shell on this
machine. Give the human both printed lines in your reply, and put neither in a pull request, commit or issue.

- **In a browser**: open the `page` address, choose Direct connection, then URI, paste the whole `connect` line and
  press Connect. "Paste pairing link" is no way in: it needs Paseo's relay, which is off here. If the page asks for a
  password, the line came without its end; the password is what follows `password=`. The page itself loads without it,
  and shows nothing of the throwaway until the connection is made.
- **In the phone's Paseo app**, with Tailscale on: Settings, Add host, Direct connection, then the same steps. This way
  has not been tried yet.
- **Then** answer "Allow plugin in this app?" with Allow.

**A throwaway with Claude or the GitHub login switched on can't be shared**, and a shared one takes neither switch. The
commands an agent runs may see the access token, and whoever is connected can have it run some. Run `down` first, then
`up` without them.

What surprises:

- **It has the live Paseo's name** in the app, because both show the machine's name. The workspaces tell them apart. The
  human removes the throwaway from the app's hosts afterwards.
- **The human's use does not count as a command**, so it stops an hour after your last one. `up` starts the hour again.
- **`share` again** makes a new address and password and closes the old ones. Nothing stores the password, so this is
  also the way when it is lost.
- **Only `down` ends the sharing** before that hour.

## What the pull request says

Every description says **what was run**, with its result, and **what was not proven**: what no test and no try
covered, and what only the human or a real release can show. The human accepts both with the merge.

## Screenshots

A **visible change** is anything a person would see differently in Paseo, including loading, empty and error states.
Without one, the pull request description says "no visible change".

- **Two views per changed state**: wide in light, and phone width in dark. All four combinations when colours or the
  theme change.
- **A "before"** only when something existing is restyled or visually repaired.
- **None on a Paseo update pull request**, also not from its first-stage check.
- **Made-up content only**, and from a throwaway Paseo. The machine's name shows on the New workspace screen, in Settings
  and in the card that opens when the mouse rests on a workspace: keep it out of the picture. At phone width it is also
  in a workspace's header, unless the name of the project's folder is long enough to push it out.

`browser resize` and `browser set-color-scheme` switch the view; 1440 × 900 and 390 × 844 are wide and phone width.
Switching resets the panel's state, so switch first, repeat the clicks, then take the screenshot.

Attach them before `down`, under a "Screenshots" heading in the description. `gh pr edit --attach` uploads the files and
rewrites the references to them in the body it is given; it needs `gh` 2.99 or newer. A later push that changes the look
replaces them.

## Reading a failed CI run

CI runs the two parts of `npm run check` side by side: the end-to-end tests are `check:e2e`, all the rest is
`check:quick`. The run's log names the step that failed. Format, lint, type and unit errors are complete there. For an
end-to-end test the run also keeps an artifact for a while:

1. **`gh run view <run id> --log-failed`** shows which test failed and what it expected.
2. **`gh run download <run id> --name test-results --dir <empty folder>`** fetches the artifact. A folder per failed test
   holds a screenshot of the last moment, the page as text in `error-context.md`, and the trace. The folder `paseo` holds
   Paseo's logs, with the plugin's server output in them.
3. **`npx playwright trace open <trace.zip>`** unpacks a trace for reading without a display. Then `trace actions` lists
   what the test did, `trace console` shows the browser's messages, and `trace snapshot <action>` shows the page at that
   moment. `trace close` cleans up.

What surprises:

- **No folder for a test, only `paseo`**: the plugin's server part did not load, so no test started. The error is in the
  log.
- **"has timed out" on `npm run check:e2e`**: the check hung and was stopped. The artifact has Paseo's logs and the
  folders of the tests that had failed by then. The test that was still running has only an unfinished trace, in the hidden
  folder `.playwright-artifacts-*/traces`. `trace open` takes the `.trace` file there that has no `recording` in its
  name, and `trace actions` then shows the hanging step as `running`.
- **No artifact**: an earlier step failed, Paseo itself did not start and its log is in the run's log, or the run was
  cancelled, normally by a newer push.

A run on your own machine leaves the same files in `test-results`, until the next run.
