# W49 T6 report: thin themed scroll bars

## Files changed
- `packages/app/src/scroll.css` (new): `* { scrollbar-width: thin; scrollbar-color: var(--scroll) transparent }`, `::-webkit-scrollbar` rules (`--s2` wide, no buttons, rounded thumb in `--scroll`, hover `--scroll-hi`), `.rail { scrollbar-gutter: stable }`.
- `packages/app/src/tokens.css`: `--scroll: var(--line2)` and `--scroll-hi: var(--t3)` in both themes.
- `packages/app/src/main.tsx`: `import './scroll.css'` after tokens.css.
- `packages/server/test/scroll.browser.test.ts` (new).
- Line endings kept (CRLF in the three existing files, CRLF in scroll.css).

## Tests
- `scroll.browser.test.ts` (headless, `--pool=threads`): 2 tests. Before the change the first failed (`--scroll` and `--scroll-hi` were undefined, so both resolved to the same colour). After: 2 passed. It checks `.rail`, `.log` and the Settings body in dark and light: `scrollbar-width: thin`, `scrollbar-color` starts with the `--scroll` value, the rail has `scrollbar-gutter: stable`, `clientWidth <= offsetWidth`. The second test checks `.ctabs` keeps `scrollbar-width: none`.
- `packages/app/test/tokens.test.ts`: 51 passed.
- `packages/server/test/split.browser.test.ts` (W45 tab drags): 1 passed.
- Guards: no-kind-branch 30, no-style-literal 10, no-cli 3, no-emdash 1, no-memory-name 4, no-provider-name 3, no-login 13: all passed. No allow list change was needed. (`packages/core/test/no-*.test.ts` outside those listed: the glob only matched the files above.)
- `tsc --noEmit` for `.` and `packages/app`: clean. eslint on the new test: clean.
- Not run: the whole app test folder (the app change is CSS only, tokens.test.ts covers it).

## Screenshots
`%TEMP%\w49-t6-shots\rail-dark.png` and `rail-light.png` (side list, one per theme; written by running the test with `SCROLL_SHOTS` set to a folder).

## Done differently
- Chromium 121+ ignores `::-webkit-scrollbar` rules when `scrollbar-width` or `scrollbar-color` is set, so the thumb hover colour (`--scroll-hi`) does not show in current Chromium. The webkit rules are kept only as a fallback for older engines. The token exists in both themes as the plan says.
- The test page code is strings in `page.evaluate` because the server package has no DOM types.
- The first full guard run took over 10 minutes and the tool moved it to the background; it finished and I waited for it. Nothing is running now.
