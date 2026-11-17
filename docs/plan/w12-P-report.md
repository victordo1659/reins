# W12 task P report (parallel CLI)

## Files (mine only)
```
 M packages/app/src/ParallelStart.tsx     (21 lines changed)
 M packages/app/src/api.ts                (4)   RunPreview gets check?: string (finding 7)
 M packages/app/src/parallelPlain.ts      (22)  now one re-export line
?? packages/server/src/parallel-plain.ts        (PLAIN_CAP_USD, PlainSpec, specFromLines moved verbatim; NOT_REPO, DIRTY, COPY added)
?? packages/server/src/cli/parallel.ts
?? packages/server/test/cli-parallel.test.ts
```
Line endings: all CRLF, kept (new files written CRLF like `cli/ask.ts`). Other files in `git status` (history, status, undo, restore-words, agents, RestorePreview, cli-status/undo tests) are U's.

## What was done
- `ParallelStart.tsx`: the `/api/check` effect, `checkOf`, the `CheckInfo` import and the `get` import are gone; the preview `.then` calls `setCheck(r.check)` when it differs; the dir effect resets `check`. The three word constants now come from `parallelPlain.js` (deviation, see below).
- `cli/parallel.ts`: `reins parallel <tasks.txt> [--cap <usd>] [--merge <run id>]`, `--yes` accepted and ignored (`booleans: ['yes']`). Flow: first preview (check, install, dirty, notRepo), dirty words plus up to 20 files, `Save them in git now? [y / n]` (TTY) with one save and one re-preview, the words line, start, wait for the setup job to make the sessions, `watch` of every task (restarted after each all-idle so fix turns keep printing), then poll `GET /api/parallel` every 1 s: `done` = exit 0, `failed`/`interrupted` = words and exit 1, `running` with `ended` on 2 polls in a row = waits for Merge: TTY asks `Merge now? [y / n]`, non-TTY prints `Press Merge in the app, or run reins parallel again with --merge <id>.` exit 0.
- Bad `--cap`, missing file, no lines, `--merge` with no id: words on stderr, exit 1.

## Commands and results
- First run of `cli-parallel.test.ts` (8 tests, before `cli/parallel.ts`): `Tests 8 failed (8)`. Cause: `reins parallel tasks.txt` was taken as an ask prompt. Example red lines: `expected +0 to be 1` (missing-file case), `expected 'Reins: working in ... ONE ... Cost: $0.0641' to contain 'Merge now? [y / n]'`, `Cannot read properties of undefined (reading 'phase')`.
- After: `Tests 8 passed (8)`; with the added `--merge` case, 9 tests (the `--merge` case run alone: passed; the full 9 were run once as 8 + 1 separately, not as one run of 9).
- `npm run typecheck`: no output after the `tsc` lines (exit clean).
- `npm run lint`: no output (clean).
- Guards: `no-style-literal`, `no-memory-name`, `no-provider-name`, `no-emdash`: 4 files, 18 tests passed. `no-kind-branch`: 1 failure, non-hard, `"hard": []`, `"noReason": []`.
- `vitest run packages/app/test/parallelPlain.test.ts packages/server/test/parallel`: 16 files, 339 tests passed; `parallelPlain.test.ts` unchanged. (`packages/app/test/ParallelStart` was dropped per finding 7: no such file.)

## Break-its (each restored; file hash equal to the saved copy afterwards)
1. CLI spec without `files: []`: `the spec it sends is the spec of specFromLines for the same text` FAILED.
2. Merge asked as soon as a task exists (no `ended` check): `Merge now? is not asked when the tasks first go idle...` FAILED (`expected 1 to be +0`; the early `y` merged before the fix turn).
3. `--cap` ignored: `--cap 3 gives capUsd 3...` FAILED (`expected 5 to be 3`).

## no-kind-branch (non-hard) for the orchestrator
New (bad), exact text:
- `packages/server/src/cli/parallel.ts`: `    if (run.phase === 'done') {` (word `done`)
- `packages/server/src/cli/parallel.ts`: `  id: string; phase?: string; ended: boolean;` (word `phase`)
- `packages/server/src/parallel-plain.ts`: `  title: string; capUsd: number; approve?: 'fence'; install?: string; gate?: string;` (words `approve` and `gate`)
- `packages/server/src/parallel-plain.ts`: `    ...(o.check !== undefined ? { gate: o.check } : {}),` (`gate`)
- `packages/server/src/parallel-plain.ts`: `    ...(o.fence ? { approve: 'fence' as const } : {}),` (`approve`)

Stale (delete) the four moved lines of `packages/app/src/parallelPlain.ts`: the `approve?: 'fence'; install?...; gate?: string;` line, `...(o.fence ? { approve: 'fence' as const } : {}),`, and `...(o.check !== undefined ? { gate: o.check } : {}),` (the type line counts for both `approve` and `gate`, so the scan prints four stale entries).

## For the orchestrator's browser run
`packages/server/test/parallel-plain.browser.test.ts` covers `ParallelStart.tsx` (finding 7): the form now takes `check` from the preview reply and no longer calls `GET /api/check`. If that test stubs or waits on `/api/check`, it needs the preview mock to return `check`; I did not read or edit it (not mine). It needs `npm run build` first.

## Deviations
- Added `NOT_REPO`, `DIRTY`, `COPY` to `parallel-plain.ts` and re-exported them from the app file, so the CLI and the form share one copy of the W11 words instead of two. The app re-export line is longer but still one line.
- The end-of-run test needs `ended` on 2 polls in a row (about 2 s), because a fix turn or the landing starts a moment after the idle row.
- No Ctrl-C handling in `parallel` (the spec has none for it): Ctrl-C is the process default.
- `reins parallel --merge <id>` is also tested (not in the spec's list).
- TTY "Save them in git now?" path is implemented but has no test (the spec's test list has only the non-TTY case).

## Not checked
- Browser tests, `npm run build`, the whole suite: not run, by the orchestrator's rule.
- `--merge` after a real restart of a run that was `running`: tested once in-process (it merged); no Windows Terminal or Git Bash run.
