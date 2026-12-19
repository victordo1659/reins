# W45 F2: the playbook canvas drifts off screen

## Root cause (two lines)
The editor-state saver (`makeSaver`, `editorState.ts`) was a pure debounce: every `set` (tab, step, camera) re-armed the 500 ms timer, so a write could wait indefinitely behind a trickle of later ones. In `live.browser` a hash switch to the other folder flushes it ~5 ms before `page.reload()`, the keepalive PUT is dropped, the saved fit camera of `live` is lost, the canvas opens fresh, `follow` scrolls it to the gate, and that follow camera (x -1468) is what the Blocks tab shows after Dismiss, with `plan` off screen at x -834.
T4 only changed the timing (more trailing `onState` calls near the reload); `bring`/`follow`/`reveal` and `Panes.tsx` are correct: each commit is a real follow of the running block.

## Fix
`packages/app/src/editorState.ts`: `set` no longer clears the timer; the first unsent change starts it (`timer ??= setTimeout(fire, delayMs)`), later changes ride along in the same PUT. Every caller (App `onState`, TextTab `setView`, camera, layout) goes through `makeSaver`, so one line covers all.

## Files changed (mine)
- `packages/app/src/editorState.ts` (1 line + comment)
- `packages/app/test/editorState.test.ts` (1 new test)

The lead's F1 changes in App.tsx, Chat.tsx, TitleBar.tsx, app.css and `split-f1.browser.test.ts` are untouched (my debug edits in App.tsx were reverted).

## Tests
- New: `editorState.test.ts` "a steady trickle of sets still saves 500 ms after the first one" fails with the debounce (no PUT at 500 ms), passes with the fix. editorState.test.ts: 34 passed.
- `live.browser.test.ts` (the symptom, :488): failed 3 of 6 runs before the fix (it was ~50-80% with my debug builds); 6 of 6 passed after.
- Browser, after `npm run build`, one file at a time (`--pool=threads --maxWorkers=1`): split 1/1, split-f1 3/3, split-menu 1/1, split-small 1/1, tabs 1/1, canvas 2/2, grips 1/1, live 1/1.
- App tests, all once: 138 files, 1726 tests passed.
- `npm run typecheck` (root and packages/app): clean. eslint on the two changed files: clean.

## Not done
No browser test that cycles Chat -> Blocks -> Chat -> Blocks: it does not reproduce the loss (the loss needs a reload within ms of a flush), so the unit test on the saver is the deterministic one and live.browser is the end-to-end one.
Not committed or pushed; no npm install.
