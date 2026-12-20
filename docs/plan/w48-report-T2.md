# W48 T2 report: start at login

## Files changed
- `packages/server/src/mods/park/login.ts` (new): `loginPlan` (pure) and `applyLogin`. win32 gets a vbs plus `reg add/delete ... Run /v Reins`. darwin gets a LaunchAgent plist. Other platforms say they are not supported. A `"` in the node or cli path is refused.
- `desktop/tray.mjs`: `readStart` (tray and atLogin), `seedLogin`, `dropPlainLogin`; `loginItem(atLogin, platform)`.
- `desktop/main.mjs`: `applyTray` uses `start.atLogin` alone (`openAtLogin = start.atLogin`). On the first desktop start (marker file `login-seeded` in userData) it saves `start.atLogin` once from `desktop.tray`. When the login item is on it calls `POST /api/park/login-plain {on:false}` (quiet on a 404 until T4).
- `packages/app/src/RestoreSettings.tsx`: checkbox "Start Reins when I log in" for everyone; "Saved." comes from the existing `saved` prop, not the hint. The tray hint no longer claims it starts Reins at login.
- Tests: `packages/server/test/park-login.test.ts` (new), `test/desktop-tray.test.ts`, `packages/app/test/tray-row.test.ts` (one added block; I changed it only for this).
- `packages/core/test/no-kind-branch.allow.json`: 7 lines of login.ts (`cmd`, `run`). The helper added only 1; I added the other 6 by hand.
- No `cli/serve.ts` or server.ts edits (lead fix B10).

## Tests
- Failed before the change: park-login (suite did not load), desktop-tray 4 of 21.
- After: park-login 8/8, desktop-tray 21/21, tray-row 4/4, no-kind-branch 30/30 (core and core-copy), core no-style-literal 10/10, server no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3, all app tests 1737/1737 (139 files). tsc root and packages/app clean, eslint clean on changed files.

## Done differently, and a problem for the lead
- **Any folder in `packages/server/src/mods/` needs a `mod.json`.** With only `login.ts` in `mods/park/`, the default pack fails to load ("`park`: mod.json is missing"). That breaks every app test (`tokens`, `plainWords`, all of them) and server tests that call `loadPack`. T1, T3 and T4 also put files in `mods/park/`, so the merged wave 1 will have this too until T4's `mod.json` lands. I ran the app tests with `login.ts` moved aside and put it back. The lead should merge a `mod.json` (or T4's) with wave 1, or place the files elsewhere. I did not add one because it is T4's file.
- `readTray` is unchanged (existing tests use it); the new `readStart` returns both values.
- The server returns the default (false) for an unsaved `start.atLogin`, so the desktop cannot tell "never saved" apart. I used a marker file in userData for the one-time copy, and it copies only when the value is not already true. If the PUT fails (400 until T1's `RESTORE_KEYS` change is merged) no marker is written and it retries next time.
- The real-Windows `reg query` check is left to the lead, as the plan says.
