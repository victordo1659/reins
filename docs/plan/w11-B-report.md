# W11 Task B report: prompt tasks, spec preview, save (server)

## Files changed
`git status --short` limited to B's files:
```
 M packages/server/src/parallel-run.ts
 M packages/server/src/parallel-wave.ts
 M packages/server/src/parallel.ts
 M packages/server/src/server.ts
 M packages/server/src/session.ts
 M packages/server/src/store.ts
 M scripts/parallel.mjs
?? packages/server/test/parallel-prompt.test.ts
```
`git diff --stat` (tracked files; the new test is untracked, 236 lines):
```
 parallel-run.ts  | 49 ++++++-
 parallel-wave.ts |  2 +-
 parallel.ts      | 13 ++++---
 server.ts        | 48 +++++++----
 session.ts       | 50 ++++++-----
 store.ts         |  2 +-
 scripts/parallel.mjs | 4 +--
 7 files changed, 124 insertions(+), 44 deletions(-)
```
Line endings kept: all seven files and the new test are CRLF (counts equal CRLF = LF before and after). No U+2014 or U+2013 in any of them.

## API as built (contract, with the review's findings 4 and 5)
- `POST /api/parallel/preview`: exactly one of `file` or `spec` (else 400 `Give a tasks file or a spec, not both.`, checked first). `spec`: bad cwd and Reins-folder words stay 400; not a repo gives 200 `{ notRepo: true }`; else 200 `{ repo, spec, dirty: string[], install?: 'npm ci' }`, or 400 `checkSpec` words, or 400 `KEY_IN_IDENTITY`. `file` is unchanged.
- `install` at top level is a suggestion from `package-lock.json`; `spec.install` is what the form sent.
- `dirty`: paths from `git -c core.quotePath=false status --porcelain=v2 -z` (see deviations), new name for a rename, untracked folders collapsed as git shows them (`dir/`).
- `POST /api/parallel/save` body `{ cwd, files: string[] }` (`files` = the `dirty` list the form showed). In order: `repoFor` (400 as today), `folderWords(repo)` (400), `files` not a list of strings (400 `files must be a list of paths.`), `claim(repo)` (409 `busyWords`), then `saveWork`: MERGE_HEAD, rebase-merge, rebase-apply or CHERRY_PICK_HEAD present, or any unmerged entry: 409 merge words; list differs from the current dirty list (sorted): 409 `The changes moved since you looked. Check the list and try again.`; a path matching the secret/bulk pattern: 409 `Some of these should not go into git: <first 5>. Ask the AI in a chat to "add a .gitignore for secrets and node_modules", then come back.`; empty `user.email`: 409 name words; `git add -A`, `git commit -q -m "Saved by Reins before running tasks"`; a git failure: 409 `Could not save: <last line>`; else 200 `{ ok: true }`. An empty list with a clean tree is a no-op 200. The claim is released in `finally`.
- `POST /api/parallel/start`: unchanged; a task may carry `prompt` instead of `playbook` (stored with `playbook: ''`).

## Code summary
- `parallel.ts`: `prompt?` on the task type; `checkSpec` refuses both (`Task "A" has both a playbook and a prompt; give one.`), a blank, non-string or NUL prompt (`task A: prompt must be a non-empty string.`); neither keeps `Task "A" has no playbook.`.
- `store.ts:21`, `parallel-run.ts` `addWorktrees`: `prompt` passed through. New in `parallel-run.ts`: `MERGE_WORDS`, `NAME_WORDS`, `MOVED_WORDS`, `dirtyOf`, `saveWork`.
- `session.ts`: `message()` now goes through `withTurn` (closing and provider checks, one copy) and `tagged()` (the old tag branch, moved whole); `runPrompt(text)` is `withTurn(() => tagged(text, []))`, exposed next to `runFile`.
- `server.ts`: `setupRun` and Resume all pick `runPrompt` or `runFile`; `unstarted` returns the task (this also fixes the truthiness test of `unstartedOf`, since a prompt task has `playbook: ''`); `repoFor(cwd, softNotRepo)`; `previewRun`; `saveRun` and the route; `Body` gets `files`.
- `parallel-wave.ts:114`: planner text starts as `t.prompt ?? ''` (a playbook file, if any, still replaces it).
- `scripts/parallel.mjs:11` and `:13`: the new words.

## Commands and results
(node as `D:\nodejs\node.exe`; the shell was PowerShell, so no `/d/nodejs` path.)
- Red first, `vitest run packages/server/test/parallel-prompt.test.ts` against the original sources (I put `git show HEAD:` copies of the six source files in place, then restored mine, hashes identical): `Tests  12 failed | 1 passed (13)` (the 1 is the playbooks-only deep-equal case).
- Green, same file with the code: `Tests  13 passed (13)`.
- Existing: `vitest run` on parallel, parallel-start, parallel-phase, parallel-wave, parallel-land, parallel-api, session-parallel, parallel-run, tags, session, wave-run, wave-gaps, wave-check, wave-fix, recover, parallel-approve, parallel-close: `Test Files  17 passed (17)  Tests  519 passed (519)`. `parallel-phase.test.ts:143` and `parallel-start.test.ts:101`, `:153` untouched and green.
- `npm run typecheck`: exit 0 (after adding `files` to `Body`; the first run caught it).
- `npm run lint`: exit 0.
- Gate vitest (no-kind-branch, no-style-literal, no-memory-name, no-provider-name, no-emdash) plus the new file: everything passes except `no-kind-branch.test.ts` "every other hit of a plain word is an exact line of the list" (in both the `core` and `core-copy` projects). That is the expected list of non-hard hits below; the orchestrator adds them (O1). No hard hit was printed.

## Tests I saw fail first
All 12 of the 13 cases that need the new code (listed in the red run above): checkSpec x2, lands in wave mode, measure, planner, preview x2, save x5.

## Break-it proofs (file restored byte-identical each time, hash checked)
1. `runPrompt` calls `startPlain` instead of the tag path: `lands in wave mode: it logs a run, finishes, and its change is kept` fails (no `run_finished`, the task never ran). Restored.
2. Install measure: relabelled as the plan says ("measure (both halves in the test)"). One test runs the same check with and without `install`; it lands with it and is `check failed, undone` without it. It proves the idea, not B's code, so it is not counted as a proof.
3. Drop the both-fields check in `checkSpec`: `checkSpec with a prompt > refuses both, a blank prompt, a non-string prompt and one with a NUL` fails. Restored.
4. Skip the `user.email` check in `saveWork`: `save > with no git email: the name words, and the tree is unchanged` fails (`Received: "Could not save: fatal: no name was given and auto-detection is disabled"`). Restored.

## no-kind-branch: non-hard hits in B's files (exact trimmed lines)
Words per line: P = playbook, M = model, G = gate, A = approve, R = run.
- `packages/server/src/store.ts:21` (P, M): `export interface ParallelJobTask { name: string; branch: string; dir: string; playbook: string; prompt?: string; model?: string; effort?: string; needs?: string[]; files?: string[]; basedOn?: string[] }`
- `packages/server/src/parallel-run.ts:95` (P, M): `export async function addWorktrees(repo: string, folder: string, id: string, tasks: Array<{ name: string; slug: string; playbook: string; prompt?: string; model?: string; effort?: string; needs?: string[]; files?: string[] }>, copy: string[], d: RunDeps): Promise<ParallelJobTask[]> {`
- `packages/server/src/parallel-run.ts:101` (P, M): `soFar.push({ name: t.name, branch, dir, playbook: t.playbook, ...(t.prompt === undefined ? {} : { prompt: t.prompt }), ...(t.model === undefined ? {} : { model: t.model }), ...(t.effort === undefined ? {} : { effort: t.effort }), ...(t.needs === undefined ? {} : { needs: t.needs }), ...(t.files === undefined ? {} : { files: t.files }) });`
- `packages/server/src/parallel.ts:101` (P, M, G, A): `export interface RunSpec { title: string; capUsd?: number; approve?: 'fence'; install?: string; gate?: string; gateRetry?: string; gateWeight?: number; reports?: string; plannerModel?: string; plannerEffort?: string; runner?: string; expectFail?: Array<{ file?: string; test?: string; reason: string }>; copy: string[]; tasks: Array<{ name: string; slug: string; playbook: string; prompt?: string; model?: string; effort?: string; needs?: string[]; files?: string[] }> }`
- `packages/server/src/parallel.ts:161` (P, M): `tasks.push({ name, slug: s, playbook: byPrompt ? '' : playbook as string, ...(byPrompt ? { prompt: prompt as string } : {}), ...(model !== undefined ? { model: model as string } : {}), ...(effort !== undefined ? { effort: effort as string } : {}), ...(needs !== undefined ? { needs: needs as string[] } : {}), ...(files !== undefined ? { files: files as string[] } : {}) });`
- `packages/server/src/server.ts:739` (R): `const unstarted = (run: Run, t: Run['tasks'][number]): ParallelJobTask | undefined => {`

Stale entries the orchestrator removes (the old versions of those lines): the same five lines without `prompt?` / `prompt:` pieces, and `const unstarted = (run: Run, t: Run['tasks'][number]): string | undefined => {`. The `tasks.push` line in `parallel.ts` also changed its `playbook: playbook as string, ...(model` text. The guard also lists `packages/app/src/parallelPlain.ts` and the app `parallel.ts` lines: those are E's.

## Deviations
1. `dirtyOf` uses `git status --porcelain=v2 -z`, not `--porcelain` with `line.slice(3)`. `git()` trims stdout, which eats the leading space of the first line (` M a.txt` becomes `M a.txt`), and the short format quotes names that hold a space. v2 with `-z` has neither problem, gives the new name for a rename, and marks unmerged entries (`u`). Same set of paths as the contract says.
2. Finding 4 item 5 (MERGE_HEAD, rebase, cherry-pick) uses `git rev-parse --git-path <name>` and a file existence check, so a linked worktree works too.
3. `message()` keeps the plain path in the same function: `withTurn` holds the closing and provider checks once, `tagged` holds the tag branch. `message()` behaves as before (tests: tags, session, recover, parallel-approve, parallel-close all green).
4. The planner test asserts the planner session's message holds the prompt. The fake engine matches `You are its planner` first, so the coder's own turn is not confused with it.

## Not checked
- Resume all with a prompt task that never started (`unstarted` returning the task, then `runPrompt`): the code path is changed, but I have no test for that exact case. The existing resume tests (parallel-api, wave-run "a kill with a queued task") pass for playbook tasks.
- Save on a real repo with a `.env` inside a new untracked folder: `git status` shows that folder as `dir/`, so the secret pattern sees `dir/`, not `dir/.env`. Only top-level and tracked-folder paths are checked. A known gap of the spec's pattern; `git status -uall` would list `node_modules` files one by one and drop the `node_modules/` match.
- Windows only: the test run was on Windows 11. Not run on Linux.
- No browser test is mine (E owns `parallel-plain.browser.test.ts`; it needs `files` in the save call).

## Browser tests the orchestrator must run
None are mine. E's `parallel-plain.browser.test.ts` calls `POST /api/parallel/save` with `{ cwd, files }` and the preview with `{ cwd, spec }`; both are live in the server source on this tree and covered by `parallel-prompt.test.ts`.

ready for gate
