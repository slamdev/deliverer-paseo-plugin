# Verifying a change

## The throwaway Paseo

A **throwaway Paseo** is a private, isolated Paseo started for one worktree or one test run, and deleted afterwards. It
stands in for the **live Paseo**, where the human's agents work. `node dev/paseo.ts` runs it and lists its commands.

1. **`up`**, after `npm ci`. The plugin runs from the worktree itself, so there is nothing to build or copy.
2. **`cli workspace create --isolation local --path . --title "Made-up work"`**. A new Paseo has no workspace, and most
   of what a plugin adds shows only inside one.
3. **`browser open <url>`** with the URL from `up`. Answer "Allow plugin in this app?" with Allow: until then the
   plugin's client part does not run. Each `browser open` starts a fresh profile, so the question comes back.
4. **Edit, then `reload`.** It fails on build and load errors. It does not catch type errors, which `npm run check`
   does. An error in the client part at run time is only in `browser console`; `logs` holds the server part's output.
5. **`down`**, once the screenshots you want to keep are attached: it deletes them with everything else.

What surprises:

- **The live Paseo's `PASEO_*` variables** are in every agent's shell, and a bare `paseo` command follows them to the
  live Paseo. `cli` drops them, so reach the throwaway through `cli` alone.
- **It has a home folder of its own**, without your logins, Git identity or settings. All agent providers are off.
- **`browser` runs in the screenshot folder** that `up` prints. The file names it prints, and relative ones you pass,
  are relative to that folder.
- **It stops by itself** after an hour without a command, when the worktree is deleted, and when its Paseo workspace is
  archived. After the hour its files stay until the next `up`, which starts empty.
- **Its temporary files** go through a short link, `/tmp/paseo-dev-*`, because the path of a socket has to be short. The
  files themselves are in the state folder, `.paseo-dev`.
- **A second one in the same worktree**, such as a test run's, takes `--instance <name>` before the command. Each has
  its own state, so neither reuses or stops the other.

## Screenshots

A **visible change** is anything a person would see differently in Paseo, including loading, empty and error states.
Without one, the pull request description says "no visible change".

- **Two views per changed state**: wide in light, and phone width in dark. All four combinations when colours or the
  theme change.
- **A "before"** only when something existing is restyled or visually repaired.
- **Made-up content only**, and from a throwaway Paseo. The machine's name shows on the New workspace screen, in Settings
  and in the card that opens when the mouse rests on a workspace: keep it out of the picture.

`browser resize` and `browser set-color-scheme` switch the view; 1440 × 900 and 390 × 844 are wide and phone width.
Switching resets the panel's state, so switch first, repeat the clicks, then take the screenshot.

Attach them before `down`, under a "Screenshots" heading in the description. `gh pr edit --attach` uploads the files and
rewrites the references to them in the body it is given; it needs `gh` 2.99 or newer. A later push that changes the look
replaces them.
