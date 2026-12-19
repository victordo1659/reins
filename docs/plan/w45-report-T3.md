# W45 T3 report

## Files changed
- `packages/app/src/Chat.tsx`: prop `focused = true`; Esc effect returns early when not focused and also yields to `.pane-drag`; Edit sends `{ id, text }` through new exported `editEvent(id, text)`; `focused` passed to Composer.
- `packages/app/src/Composer.tsx`: prop `focused = true`; mount focus only when focused; `id={focused ? 'chat-input' : undefined}`; the Edit listener uses new exported `editText(ev, id)` and ignores other chats' ids (effect deps now `[id]`).
- `packages/app/src/ChatTabs.tsx`: props `name` (default "Open chats"), `onDrag` (tab button `onPointerDown`, left button only), `more` (items put before Close tab).
- `packages/app/test/paneReady.test.ts`: new.

## Tests run
- `paneReady.test.ts`: 3 tests; all 3 failed before the change, pass now.
- `tabs`, `unsent`, `chat-actions` browser tests (they live in `packages/server/test`, not `packages/app/test`), after `npm run build`: 1, 1, 7 passed.
- Guards `packages/core/test/no-*.test.ts` (30) and `packages/server/test/no-*.test.ts` (10): pass. `no-kind-branch` passed without any allow-list change.
- `tokens.test.ts`: 3 passed. All app tests: 137 files, 1700 passed.
- `tsc --noEmit` on `.` and `packages/app`: clean. eslint on the changed files: clean.

## Done differently
- The Edit-detail test calls two small exported helpers (`editEvent` in Chat, `editText` in Composer) rather than rendering a Chat, since effects do not run under `renderToStaticMarkup`.
- The plan's browser test paths say `packages/app/test`; the files are in `packages/server/test`.
- The Esc behaviour of two busy panes is not tested here (T4 owns it).
