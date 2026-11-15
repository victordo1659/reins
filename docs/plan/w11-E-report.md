# W11 Task E report: the plain form (app)

## Files changed
`git status --short` limited to E's files:
```
 M packages/app/src/ParallelStart.tsx
 M packages/app/src/api.ts
 M packages/app/src/parallel.ts
 M packages/server/test/agents.browser.test.ts
?? packages/app/src/parallel-plain.css
?? packages/app/src/parallelPlain.ts
?? packages/app/test/parallelPlain.test.ts
?? packages/server/test/parallel-plain.browser.test.ts
```
`git diff --stat` (tracked files):
```
 packages/app/src/ParallelStart.tsx          | 147 ++++++++++++++++++++++++++--
 packages/app/src/api.ts                     |   9 +-
 packages/app/src/parallel.ts                |   2 +-
 packages/server/test/agents.browser.test.ts |   2 +-
```
Line endings: all files CRLF, same count of CRLF and LF before and after; new files written as CRLF. No U+2014 or U+2013 in any file I wrote.

`agents.browser.test.ts` is in E's list by plan-review finding 2: line 282 now waits for `getByRole('textbox', { name: 'One task per line' })` (one line, nothing else).

## Commands and results
- `npx vitest run packages/app/test/parallelPlain.test.ts` before code: RED, `Error: Cannot find module '../src/parallelPlain.js' imported from '.../parallelPlain.test.ts'` (Test Files 1 failed, no tests). After `parallelPlain.ts`: `7 passed (7)`. The `checkSpec` case ran against B's `checkSpec`, which already accepts `prompt` in the tree, so no case waited on B.
- `npx tsc --noEmit -p packages/app`: exit 0.
- `npm run typecheck`: the root `tsc --noEmit` fails on B's file only (`packages/server/src/server.ts(646,26)`, `(646,39)`, `(650,48)`: `Property 'files' does not exist on type 'Body'`). That stops `&&` before the app pass, so I ran the app pass alone (exit 0). Not mine, not touched.
- `npm run lint`: exit 0, no output.
- Gate vitest (no-kind-branch, no-style-literal, no-memory-name, no-provider-name, no-emdash, plus `parallelPlain`, `parallel-phase`, `parallel-approve`, `parallel-wave`, `parallel-polish`, `parallel-fix` in the app project): `Test Files 2 failed | 11 passed`, `Tests 2 failed | 142 passed`. The 2 failures are `no-kind-branch` (project `core` and its copy `core-copy`), see the guard section. no-style-literal, no-memory-name, no-provider-name, no-emdash and all the app parallel tests pass.
- No `build`, no browser test, no `npm test`, no git add, commit or stash was run.

## Break-it (unit), each restored and byte-identical (file hash compared)
- Drop `files: []`: `specFromLines > every task has files: [] so the run is a wave` fails.
- Drop the `${i + 1}. ` prefix: `numbers the names ...` and `two identical lines pass the checker with two slugs` fail (the second is the named one).
- Always set `approve`: `sets approve only when the fence is on` fails.
After restore: `7 passed (7)`.

## no-kind-branch: hits from E's files (non-hard; no hard hit)
Exact trimmed lines, for the allow list:
- word `gate`, `packages/app/src/parallelPlain.ts`: `title: string; capUsd: number; approve?: 'fence'; install?: string; gate?: string;`
- word `approve`, `packages/app/src/parallelPlain.ts`: the same line.
- word `gate`, `packages/app/src/parallelPlain.ts`: `...(o.check !== undefined ? { gate: o.check } : {}),`
- word `approve`, `packages/app/src/parallelPlain.ts`: `...(o.fence ? { approve: 'fence' as const } : {}),`

These are the server's own request keys (`gate`, `approve`), so they cannot be avoided. Stale entries to remove: the four `packages/app/src/parallel.ts` entries (words `approve`, `gate`, `model`, `playbook`) for the `export interface RunSpec { ... }` line, which left the file.

The guard also prints B's hits (`store.ts`, `parallel.ts`, `parallel-run.ts`, `server.ts` `unstarted`); those are B's.

## Browser tests the orchestrator must run (I did not run them)
- `packages/server/test/parallel-plain.browser.test.ts` (new, one `it`): plain form opens with heading and `One task per line`; a non-git folder shows the not-a-git-project words and Start is off; a dirty repo shows the dirty words and `new.txt`, Start off, `Save them in git now` clears them (last commit subject `Saved by Reins before running tasks`) and Start turns on; the words line shows `your check (node --version) passes`; the fence box switches to `Each tool request asks you in the task's chat.` and back; `Use a tasks file instead` shows the old form and Read with a missing file raises the `Cannot read the tasks file.` toast; Start gives rows `1. fix the nav` and `2. add a footer` under one `2 tasks at once` group. The temp repo has a repo-local `user.name` and `user.email`; a session is created in it and `PUT /api/check` saved before the form opens (finding 11).
- `packages/server/test/agents.browser.test.ts`: step 8 changed as above.
Points most likely to need a fix on first run: the role names `Project folder` and `One task per line` (wrapping labels), `.agents .ag .agname` for task rows, the group button name `2 tasks at once`, and whether the repo stays clean after `POST /api/sessions` (Start needs a clean tree).

## Deviations
1. `specFromLines` option `gate` is named `check` (the body key stays `gate`): the brief says no pack word as a parameter name. This removed two guard hits. The unit test uses `check`.
2. `previewRun` returns a union, `{ repo, spec, dirty?, install? } | { notRepo: true }`, exported as `RunPreview`; the file form narrows with `'spec' in r`.
3. `saveWork(cwd, files)` takes the list the form showed (finding 4, binding), matching B's `saveRun` (`files` required).
4. The plain form's folder is passed on to the tasks-file form (and back) through `ParallelStart`, so Read works when the board has no folder. The tasks-file form itself is unchanged except for a new link, `Use the plain form instead`, to come back.
5. Install box (finding 5): filled from the first preview for a folder only, never overwritten after the user touches it (an emptied box stays empty); changing the folder resets it.
6. Save and preview refusals (409 words, 400 checker words) show inside the form as an alert; a Start failure still goes to `onError`.

## Could not check
- The browser test (not run, by order), and the form in a real browser: layout, the 300 ms debounce feel, and the css.
- Root `npm run typecheck` as a whole (blocked by B's `server.ts` errors at the time of the run).
