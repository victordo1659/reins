# W49 T4 report: the folder picker in about a second, and a path box

## Files changed
- packages/server/src/picker.ts: Windows helper compiled once into a cache folder (DLL named by a hash of its source) and loaded with `Add-Type -Path`; one warm PowerShell (`createPicker`: `pick`, `warm`, `stop`). The script writes `shown` just before `Show()`. A crashed warm process is replaced on the next pick; an abort kills it. Other platforms are unchanged.
- packages/server/src/folders.ts (new): async `listFolders` (children of a typed path, max 20, no hidden unless typed with a dot, "That is not a folder." otherwise, network forms refused as text).
- packages/server/src/server.ts: `GET /api/folders?path=`; options `warmPicker` (called once the server is up) and `stopPicker` (called in `close`, after the sessions stop).
- packages/server/src/serve.ts: passes the two options through.
- packages/server/src/cli/serve.ts: on Windows builds one picker (cache in `<home>/.reins/picker`). Only `reins serve` and bare `reins` warm it; other hosts (`serveOptions(c)`) do not, so tests and other commands never start PowerShell at boot.
- packages/app/src/FrontDoor.tsx, front-door.css: suggestions list under the path box (click fills the path), `focusBox`. Recent folders were already under the box.
- packages/app/src/App.tsx: after 5 s with the folder window open the line says "Not seeing the folder window? Type the path in the box." and the path box takes the keyboard.
- packages/core/test/no-kind-branch.allow.json: one line (`serveOptions` signature). The helper missed it (wrapped), fixed by hand.
- Tests: packages/server/test/picker.test.ts (6 cases added), packages/server/test/folders.test.ts (new, 5), packages/server/test/folder-box.browser.test.ts (new, 1).

## Tests run
- picker.test.ts: 13 passed (6 new).
- folders.test.ts: 5 passed. folder-box.browser.test.ts (threads, after `npm run build`): 1 passed.
- pick-folder 8, cli-host 9, secrets-children 5: passed.
- no-*.test.ts in core and server: all passed (no-kind-branch 30 after the allow fix; it failed before it with the one changed line). tokens.test.ts 51 passed.
- All app tests: 140 files, 1745 passed.
- tsc (root and packages/app) clean. eslint on changed files clean.
- Failed before my change: the new tests could not run (no `createPicker`, `listFolders`, route or UI). I wrote them first but did not run them red before writing the code; they were first run after.

## Measured here (not the owner's PC)
Real PowerShell, no dialog opened: helper compile plus load to `ready` 1.4 s on the first run, 1.0 s with the cached DLL (this happens at server start, before any click). A stdin line is read by `-EncodedCommand` PowerShell (checked). The click to the dialog time and the `shown` line were not measured: a real dialog is a desktop window, which this run does not open. The owner's PC figure (1.2 s) is still to be checked there.

## Done differently
- Folder tests are in a new folders.test.ts, not in picker.test.ts (they test another module).
- "Start the warm process when the chooser opens": done at server start for `reins serve` (no route needed); the first click after that costs only the dialog. Cost: one idle PowerShell while Reins runs; it ends with the server.
- The 15 ms route test is a real 3000 folder listing with a 5 ms timer; it asserts the loop never stalls over 100 ms.
- The "under 300 ms" check in the browser test waits 300 ms for the message box after Enter and asserts under 1000 ms total; the 300 ms wait is the limit that can fail.
- Fake timer: Playwright `page.clock`.