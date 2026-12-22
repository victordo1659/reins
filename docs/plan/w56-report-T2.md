# W56 T2 report: the desktop smoke never shows a window

## What changed

- `desktop/tray.mjs`: `showAtStart(argv)`, false for `--smoke` and `--hidden`.
- `desktop/main.mjs`:
  - The window is shown at start only when `showAtStart(process.argv)`.
  - `show()` does nothing in the smoke run (second instance, dock click and tray all go through it).
  - In the smoke run, before the single instance lock: `REINS_HOME` is set to a fresh temp folder if it was empty, and `userData` moves to `<REINS_HOME>/electron`.
  - At the end the smoke reads `win.isVisible()`. A shown window prints `SMOKE FAIL: the window was shown` and exits 1.
- `test/desktop-tray.test.ts`: four new tests.

## Tests

- `test/desktop-tray.test.ts`: 27 passed. The 4 new ones were seen failing first (23 passed, 4 failed).
- `test/desktop-update.test.ts`: 9 passed.
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the three changed files: clean.
- Line ends stay CRLF. No lines for `no-kind-branch.allow.json`; that guard was not run, since no file under `packages` changed.

## Done differently

- `userData` uses `path.resolve`, not `path.join`: `smoke.mjs` can give `/tmp/...`, which has no drive letter on Windows, and `setPath` wants an absolute path.
- `REINS_HOME` is set with `||=` so the home `smoke.mjs` passes is kept.
- No show-event counter, as the lead fixes say.

## Not done

- The smoke was not run, old or new, and no window was opened. The new tests check `showAtStart` and the text of `main.mjs`, so the real Electron behaviour is unproven until the lead runs `npm run pack` and `npm run smoke` with the owner there. Expected: SMOKE OK and no window.
- The one `SMOKE FAIL: memory` from the plan's trial is still unexplained. If it shows again, run the old build a few times on fresh copies before blaming this change (only with the owner there, since the old smoke opens a window).
