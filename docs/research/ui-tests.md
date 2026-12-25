# Testing the plugin's UI code outside Paseo

Research for [Testing the plugin's UI code outside Paseo](https://github.com/slamdev/deliverer-paseo-plugin/issues/4),
done 2026-12-25 against Paseo 0.22.4. The proof code is in [`ui-tests/`](ui-tests/).

## Answer

Yes, plugin UI can be tested without Paseo. The screen that `paseo plugin init` generates renders unchanged in Vitest,
takes a press and shows a faked server reply, in about a second.

Recommended: **Vitest with `react-native-web`, jsdom and Testing Library**. The same setup also runs in headless Chrome
through Vitest's browser mode, where widths and positions are real. Paseo tests its own app both ways.

Three limits:

- **Paseo's own components are missing.** The published `@getpaseo/plugin/client/ui` contains no code, so each
  component the plugin uses needs a hand-written stand-in.
- **The clean way to fake the server uses an import Paseo calls private.** It works in tests, but may change in any
  release.
- **No test here involves Paseo or a phone.** Look and feel inside Paseo, and iOS and Android, need other checks.

`react-test-renderer`, which the two plugins named in the ticket use, is deprecated and unmaintained. Do not start with it.

## What the published package provides

`@getpaseo/plugin@0.22.4` from npm: values its typings declare, against values its JavaScript exports.

| Entry | Present | Missing at runtime |
|---|---|---|
| `@getpaseo/plugin` | 9 of 9 | none |
| `/client` | 24 of 30 | `useSettings`, `useActionScope`, `useActionHandler`, `useHosts`, `getPaseoClient`, `openExternalUrl` |
| `/client/ui` | 0 of 34 | everything: the file is `export {}` |
| `/client/react-native` (deprecated) | 0 of 35 | everything |
| `/client/host` | 19 of 19 | none |

- The missing ones are only [declared in the SDK][sdk-declare]. The app [supplies them when it loads a plugin][host-require].
  In a test they are `undefined`, and TypeScript does not warn.
- `useRpc` is real code. It needs a provider around it and checks the reply against the contract. That provider,
  `PluginRpcProvider`, is exported only from `/client/host`.
- Paseo's docs call `/client/host` ["private to the app host; plugins cannot import it"][docs-private]. The plugin
  compiler [refuses it][compiler-private], but only in files reachable from the plugin's entries, which tests are not.

## Does Paseo offer a test host?

No. The SDK has no testing entry, and the plugin docs and the `paseo-plugin` skill describe no way to test UI. The five
test files in Paseo's `plugin-examples/` cover no UI. The app has a helper, [`installTestPlugins`][host-testing], but it
belongs to the private `packages/app` and is not published.

Paseo's own approach is the useful model: its Vitest config [replaces `react-native` with `react-native-web`][host-alias]
and has a [browser project running Chromium through Playwright][host-browser].

## How existing plugins do it

| Plugin | What it fakes | What its tests prove |
|---|---|---|
| [oliexe/paseo-bots][bots] | `react-native` in 29 test files, as plain names such as `"View"`; often `useRpc` and Paseo's components too | The plugin's own logic: which values it passes on, and in what order. `select-menu.test.tsx` even supplies the measured sizes by hand. |
| [anh-chu/paseo-plugin-genui][genui] | `react-native` and all Paseo client entries | The same, including branches on a fake `Platform.OS` |
| [lerenn/paseo-playbooks][playbooks] | `react-native`, `useRpc`, Paseo's components | It calls components as functions and inspects the result. It also imports `/client/host` in tests. |

paseo-bots covers the real interface separately: its `e2e/` drives Paseo's web UI in headless Chromium against a
throwaway daemon. I read these tests and did not run them.

## The options

All five were run on the generated `client/greeting.tsx`, unmodified. Times are for one project from a cold start.

| Option | Time | What is real | Catches | Misses |
|---|---|---|---|---|
| **`react-native-web` + jsdom** (recommended) | 1 s | Web versions of the components, roles, disabled buttons, resolved styles | Wrong text, press, call or reply; wrong padding for `compact` | Layout: jsdom has none |
| **Same, in headless Chrome** | 1.5 s | All of the above plus layout | Wrong widths and positions at 390 px and 1280 px; gives screenshots | Phone behaviour |
| **`vitest-native`** | 0.8 s | React Native's own JavaScript, as iOS or Android | Bare text outside `<Text>`, which crashes a phone and passes the web tests | Layout, native views, HTML elements |
| **`react-test-renderer`** | 0.6 s | Only React; components are names | Wrong text, call or reply | Presses a disabled button without complaint |
| **Unmodified `react-native`** | n/a | n/a | n/a | Does not load: "Flow is not supported" |

- **`react-test-renderer`**: its [README][rtr] says "deprecated and no longer maintained", also in 19.3.1. React
  [recommends Testing Library][rtr-warning] instead.
- **React Native Testing Library** replaced it with `test-renderer`, but [supports only React Native's Jest setup][rntl].
  Using it with `vitest-native` works here and is explicitly unsupported.
- **`vitest-native`** is the only option that runs iOS and Android code paths. It is a beta by one main author, started in
  March 2026, and [needs React Native 0.86 to 0.88][vn]. A good second step, not a foundation.

## The proof

[`tests/greeting.dom.test.tsx`](ui-tests/tests/greeting.dom.test.tsx) shows the text, presses the button and sees the
faked reply. It also shows that:

- a reply that breaks the contract is refused, because `useRpc` is the real one
- the plugin's real `index.server.ts` can answer in the same process: "Hello, Paseo!"
- the real `index.client.tsx` registers the screen, and its sidebar item opens it

[`tests/greeting.browser.test.tsx`](ui-tests/tests/greeting.browser.test.tsx) repeats it in Chrome at both widths:
[phone](ui-tests/screenshots/phone.png), [desktop](ui-tests/screenshots/desktop.png). The `gaps` tests pin down the
limits listed on this page.

Result: 24 tests pass, on a clean copy, and both typechecks pass. I then broke the screen in five ways:

| Change to the screen | jsdom | Chrome | `vitest-native` | `react-test-renderer` |
|---|---|---|---|---|
| Button does nothing | caught | caught | caught | caught |
| Reply not shown | caught | caught | caught | caught |
| `compact` ignored | caught | caught | missed | missed |
| Bare text in the button | missed | missed | caught | missed |
| Text 9999 px wide | missed | missed | missed | missed |

These results are about the assertions written here. The Chrome test would catch the last one if it checked for overflow.

To run it, copy `ui-tests/` over a fresh `paseo plugin init` scaffold, then `npm install --ignore-scripts`,
`npm run typecheck` and `npm test`. The browser project uses the installed Google Chrome.

## What is faked

- **The daemon and the connection.** A function answers the call. No socket, plugin process or timeout is involved.
- **Most of Paseo's surroundings.** The app wraps a screen in [providers][host-providers] for the Paseo client, RPC,
  translations, workspace state, composers and layout. The tests supply RPC and React Query only.
- **The screen's props.** Theme colours, `compact`, platform and navigation are written by hand.
- **Paseo's components.** `SidebarRow` is a stand-in.
- **React Native**, by its web version, except in `vitest-native`.

`useRpc` can instead be mocked, which avoids the private import; `tests/mock.dom.test.tsx` proves it. The price is that
replies are no longer checked against the contract.

## What only a real Paseo shows

- That Paseo compiles, loads and accepts the plugin.
- Paseo's real components, themes, font sizes, headers, tabs and navigation.
- When Paseo sets `compact`, and the size it really gives a panel.
- On a phone: native layout, keyboard, safe areas, scrolling and gestures. Paseo's docs call a component that
  ["works in your browser and crashes on a phone"][docs-phone] the most common plugin bug.

## Setup facts for later tickets

- **Test on the versions Paseo ships**, not the scaffold's. Paseo 0.22.4 has React 19.2.3, React Native 0.86.3 and
  `react-native-web` 0.21.2; the scaffold pins React 19.1.0 and React Native 0.81.5. The jsdom, Chrome and
  `react-test-renderer` tests of the screen passed on both sets.
- **Pin `react-dom` to exactly React's version.** A `^` range made npm refuse the install.
- **Vitest 5 refuses the scaffold's `@types/node` 20.** It wants 22, or 24 and later.
- **Keep tests in `tests/`, with their own `tsconfig.json`.** They need the DOM typings that the scaffold leaves out on
  purpose, and the scaffold's `files` list then keeps them out of the npm package.

## Not proven

- Anything on an iOS or Android device or simulator.
- That a stand-in behaves like Paseo's component. Nothing was compared with a real Paseo.
- Hooks beyond `useRpc`. `useSubscription`, `useWorkspace`, `useAgent`, `usePaseo` and `useTranslation` have providers in
  `/client/host`, but no test here uses them. `useSettings` would have to be written by hand.
- An embedded `AgentChat`, which the Run tab needs. Outside Paseo it can only be a stand-in.
- The plugin compiler accepting a plugin that has a `tests/` folder. That comes from reading the compiler.
- The browser project on a GitHub Actions runner.

## Sources

Paseo source links point to commit `51e8c22` of `main`, a few days after 0.22.4. The package table comes from the npm
release itself. Library facts were checked in the installed packages and current docs.

[sdk-declare]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/plugin/src/client/index.ts#L137-L185
[host-require]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/app/src/plugins/evaluate.ts#L951-L978
[docs-private]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/public-docs/reference/plugins.md?plain=1#L263
[docs-phone]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/public-docs/reference/plugins.md?plain=1#L288-L300
[compiler-private]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/server/src/server/plugins/compiler-build.ts#L294-L300
[host-testing]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/app/src/plugins/testing.ts#L16-L23
[host-alias]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/app/vitest.config.ts#L390-L396
[host-browser]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/app/vitest.config.ts#L220-L240
[host-providers]: https://github.com/getpaseo/paseo/blob/51e8c22bf26be3284fe4260394586329da7202a2/packages/app/src/plugins/installation-provider.tsx#L59-L118
[bots]: https://github.com/oliexe/paseo-bots/tree/72870008b9c5b2d346ac8d0261bd808c33aa75a0/tests
[genui]: https://github.com/anh-chu/paseo-plugin-genui/tree/65bf5f6d371a957cf7849054396d96470c1c894e/client/components
[playbooks]: https://github.com/lerenn/paseo-playbooks/blob/67e188a2319a1e11cf000713edba8b578b11583f/client/start-form.test.ts
[rtr]: https://www.npmjs.com/package/react-test-renderer
[rtr-warning]: https://react.dev/warnings/react-test-renderer
[rntl]: https://github.com/callstack/react-native-testing-library/blob/main/docs/guides/testing-environment.md
[vn]: https://github.com/danfry1/vitest-native#requirements
