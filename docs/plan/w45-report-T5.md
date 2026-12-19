# W45 T5 report

## Files changed
- `packages/app/src/commandBar.ts`: new AppCtx fields (`panes`, `paneTabs`, `others`, `split`, `moveTo`, `nextPane`, `join`) and the "Panes" group (Split right, Split down, Move to other pane / Move to pane N, Next pane, Put all chats in one pane), all through `add`.
- `packages/app/src/App.tsx`: `splitChat`, `moveChat`, `joinAll`, `more(paneId, chatId)`, `nextPane` (the T4 shortcut body, now shared), the new AppCtx values, `more` passed to `ChatTabs`.
- `packages/app/test/commandBar.test.ts`: ctx defaults and a "panes" block (3 new tests).
- `packages/server/test/split-menu.browser.test.ts`: new.

## Tests run
- commandBar.test.ts: 15 passed. The 3 new ones failed before the change (3 failed, 12 passed).
- split-menu.browser.test.ts: 1 passed. Not seen failing first: I wrote the App change before the browser test.
- command-bar.browser 1, split.browser 1, tabs.browser 1: passed.
- Guard tests (`packages/core/test/no-*`, `packages/server/test/no-*`): all passed, no allow-list change needed.
- All app tests: 138 files, 1725 passed (includes tokens.test.ts).
- tsc `-p .` and `-p packages/app`: clean. eslint on the 4 files: clean.

## Done differently
- The plan says pass `more` to `<Panes>`. `Panes` draws only through its `render` prop and `ChatTabs` already has a `more` prop, so I passed it to `ChatTabs` in App's render. `Panes.tsx` is untouched (T6 owns it).
- "No room" uses the same sizes as `Panes.hit` (560 wide for right, 400 high for down) against the pane's `getBoundingClientRect()`.
- Menu and bar go through T4's `dropLayout`, so `selected`, the hash and a refused "Discard unsaved changes?" follow lead fix 2. After a menu or bar move, `ctab-<id>` gets keyboard focus (review item); the browser test checks it after the Shift+F10 move.
- The browser test counts `.ctabs [role=tab]`, because each pane also has Chat and Playbook tabs.
