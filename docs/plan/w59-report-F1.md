# W59 F1: report

All eight points are done. I checked each review point in the code and found none wrong. Two that the review had not tried are real: the mouse wheel changed 0.3 to 0.31 in headless Chromium, and `serve.ts` calls `open(url)` without waiting, so a failed load of the main window had nothing to catch it.

## What changed

1. **Typed text between windows** (`Composer.tsx`, `unsent.ts`)
   - Ending an edit reads the draft as it is now.
   - A pending save goes out on `blur` too.
   - The box takes another window's text when no edit is on and it either has no focus or still holds the text from before (`takesUnsent`).
   - An edit no longer keeps its own copy of the draft. The review asked to store the read text in `editSent`. I made the mount read it from `unsent.ts` instead, so an edit sent while the box is away cannot bring back an old copy either.
2. **"of null"** (`parallel.ts`): "of N" is left out when there is no limit.
3. **Limits page** (`limits.tsx`): the new hint; the wheel takes the focus off a box; Fix tries and New directions are under More, in a group "Failed parallel tasks". The main view has Dollars per chat, Model calls per reply, Goal rounds and Fix rounds. New pictures in `w59-shots/`, looked at.
4. **Alerts** (`notify.ts`, `App.tsx`): the choice is read when the alert is made; an alert with no chat has a tag; a failed lock check counts as no other focused window.
5. **`desktop/main.mjs`**: a failed load of the main window logs fixed words only.
6. **`scripts/prompt-sizes.mjs`**: the tighter pattern.
7. **Words**: CHANGELOG entry for W59; the two old texts now point to Settings > Limits.
8. **Tests**: the cases asked for, listed below.

## Tests

All pass. Each file was run alone.

| File | Passed | Seen failing first |
|---|---|---|
| app/unsent | 8 | 3: the old value, when the box takes the text, flush on blur |
| app/parallel-fix | 19 | 1: null limit |
| app/limits | 8 | 3: 0 in Fix rounds (the hint; saving 0 already worked), More, wheel |
| app/notify | 21 | 3: choice, tag, failed lock check |
| server/sizes | 5 | 1: a plain-words `size` line got through |
| test/desktop-tray | 33 | 1: the main window's load had no catch |
| app/seams, paneReady, warmAllow, settingsRegistry | 11, 3, 3, 4 | no new cases |
| windows.browser | 2 | 1a, then 1b, then alerts off, each on the build before its fix |
| chat-cap.browser | 1 | the wheel |
| chat-actions, settings, notify, goal-chip, split-small, drafts (browser) | 14, 1, 1, 1, 1, 1 | no new cases (`settings` only has a new comment) |
| core/no-kind-branch | 30 | not changed |

- The single window checks (draft after a reload; fast typing in the middle of a text keeps the caret and every letter) passed on the old build too. They are guards.
- The 1b steps for typing and for sending are in one test, so only the typing step was seen failing. The send step was not seen failing on its own.
- Both typechecks, eslint on the changed files and `node --check desktop/main.mjs` are clean. The build passed, each time with a fresh temp `REINS_HOME`.

## `no-kind-branch.allow.json`

No lines to add: the test passes as it is.

## Not done, and limits

- The browser's own history list: left out, as asked.
- Not tried: the desktop app, and focus between two real windows (the browser tests stub it).
- A key typed in the second window before the first window's late save arrives still wins over that save. The gap is very short.
- After alerts are turned on or off in one window, the other window's status bar shows the old state until a reload. Its alerts follow the new choice.
