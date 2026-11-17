# W12 task U report (undo, history, status)

## Files (git status --short, my files only)
```
 M packages/app/src/RestorePreview.tsx
 M packages/app/src/agents.ts
 M packages/server/src/agents.ts
?? packages/server/src/cli/history.ts
?? packages/server/src/cli/status.ts
?? packages/server/src/cli/undo.ts
?? packages/server/src/restore-words.ts
?? packages/server/test/cli-status.test.ts
?? packages/server/test/cli-undo.test.ts
```
git diff --stat (tracked files): RestorePreview.tsx 12 (+2 -10), app agents.ts 3 (+2 -1), server agents.ts 3 (+3). All files are CRLF like their siblings (checked CR count = LF count, new files converted).

## What was done
- `restore-words.ts`: `fileWords` with a local `clock`/`two` (review finding 5); `RestorePreview.tsx` imports it by relative path `../../server/src/restore-words.js` (finding 4) and no longer uses `PointFile`. Nothing else imported `fileWords` from `RestorePreview`, so no re-export was kept.
- `agents.ts` (server): `agentState(status, open)`; app `stateOf` = `agentState(s.status, s.open.length)`, imported by relative path.
- `cli/history.ts`: exports `jobsOf(host, cwd)` and `filesOf`, which `undo.ts` reuses. Reads `GET /api/state` then `GET /api/sessions/<id>/log` (finding 3); a point needs `before` and at least one file; undone = newest `point_choice` of that id is `restored`; newest first by `ended`, 20 shown. Uses `c.cwd`, never `process.cwd()` (finding 1).
- `cli/undo.ts`: preview `GET .../restore?point=<id>&to=before`, prints files with `fileWords`, later/truncated/busy lines, asks with `askLine` (H's), applies with the preview's `current`; 409 clobber adds `Run reins undo again to look at the new state.`; non-TTY without `--yes` refuses. `booleans: ['yes']`.
- `cli/status.ts`: `connect({ start: false })`; `none` prints the not-running words, exit 0; `dead` returns 1; else needs-you first, then running, then footer. Orders: undo 20, history 30, status 40.
- Both new tests pass `cwd` and a temp `REINS_HOME` and `REINS_CLAUDE` (finding 1).

## Tests seen failing first
`node node_modules/vitest/vitest.mjs run packages/server/test/cli-undo.test.ts packages/server/test/cli-status.test.ts` before any code: `Test Files 2 failed (2)  Tests 11 failed (11)`. Sample: `AssertionError: expected 'usage:\n  reins  (ope...' to contain 'Reins will not put files back without...'` (the commands did not exist, so `undo` went to USAGE).
Green after code: `Test Files 2 passed (2)  Tests 11 passed (11)` (also re-run after the CRLF conversion).

## Break-its (each mutated, test failed, restored; hashes of undo.ts, status.ts, agents.ts identical to before)
1. `current` from a fresh GET preview instead of the first preview: `cli-undo > a file that changes between the look and the answer...` fails (`expected +0 to be 1`).
2. Newest job without the undone filter (`jobs[0]`): `cli-undo > with two points...` fails (`expected true to be false`).
3. `status` with `start: true`: `cli-status > with no server it says so...` fails (it printed `Nothing is running.` and the server started).
4. `agentState` without `open > 0`: `cli-status > agentState > an open question needs you...` fails. The existing `app/test/agents.test.ts` did NOT fail (as the review predicted, waiting always comes with an open question).

## Gate
- `npm run typecheck`: no output after the two tsc lines, exit clean.
- `npm run lint`: `eslint .` clean.
- no-style-literal, no-memory-name, no-provider-name, no-emdash: 5 files / 18 tests passed.
- `no-kind-branch`: 1 failing test, every hit is in P's files (`cli/parallel.ts`: `done`, `phase`; `parallel-plain.ts`: `gate`, `approve`; stale `app/src/parallelPlain.ts` lines). No hit in my files, so no U allow-list lines to add or remove.
- `cli-undo` + `cli-status`: 11 passed. `packages/app/test/agents packages/server/test/restore`: 4 files, 81 passed, 2 skipped.
- I did not run build, the whole suite or any browser test.

## Browser tests
None changed or owned. The app Agents board (`stateOf`) and the restore preview card changed in imports only; the orchestrator's `agents.browser.test.ts` and `smoke.browser.test.ts` at the gate cover them, and the build must resolve `../../server/src/restore-words.js` and `../../server/src/agents.js` in the app bundle (not run by me).

## Deviations and not checked
- `fileWords` was not re-exported from `RestorePreview.tsx` (no importer).
- Undone rule follows the spec (newest `point_choice` is `restored`). The server's `apply` logs `to: 'restored'` for both a restore and an undo-of-restore, so after the app's "Undo restore" a job still shows `[undone]` here. Not changed (spec says out of scope).
- `history`/`undo` with an own host call `host.release()`, which prints `Saving notes from this job, then closing...` from H's code even though no job ran. Wording belongs to H's `cli-host.ts`.
- Real Windows terminal and Git Bash behaviour of the `y / n` prompt not measured.
