# W12 Task S report: cli.ts split and registry

Worktree E:/coding/reins-wt-w12. No git add, commit, stash, checkout or reset was run.

## Files

`git status --short` limited to S's files:
```
 M packages/server/src/cli.ts
?? packages/server/src/cli-command.ts
?? packages/server/src/cli/            (open.ts serve.ts run.ts check.ts print.ts doctor.ts)
?? packages/server/test/cli-registry.test.ts
```
`git diff --stat -- packages/server/src/cli.ts`: 1 file changed, 39 insertions(+), 194 deletions(-).
Line endings: the worktree is CRLF (index LF, autocrlf). `cli.ts` was CRLF and stays CRLF (90 lines, 90 CRLF). The new files are CRLF too. No U+2013 or U+2014 in any of them.

## Inputs used (file names differ from the brief)
The brief names `2026-11-15-w12-ship-plan.md` and `...-ship-spec.md`. They do not exist. I used `docs/plan/2026-11-16-w12-cli-plan.md` and `...-cli-spec.md`, the files `w12-plan-review.md` points at. The branch is `feat/w12-cli`, not `feat/w12-ship`. The tool set had no bash, so every command ran in PowerShell with `node` from `D:\nodejs`.

## Review findings applied
- 1: `Io.cwd?`, `CliCtx.cwd` set as `io.cwd ?? process.cwd()`. `run.ts` uses `c.cwd`.
- 2: `main(argv, io, commandsDir = fileURLToPath(new URL('./cli/', import.meta.url)))`. The test plants self-contained files in `mkdtemp` folders, each with a `package.json` of `{"type":"module"}`, and passes them as `commandsDir`.
- 2: with no `ask` command registered (wave 1), a prompt prints USAGE plus the ask hint and exits 1.
- 10: `serveOptions(c: CliCtx): Omit<ServeOptions, 'stop' | 'open' | 'port'>`, appDir URLs `['../../app/', '../../../app/dist/']`.
- 12: a bare prompt runs `ask` with `pos` = every positional word in argv, flags parsed from the whole argv. `reins ask ...` gets the words after `ask`. `booleans` is the union of every command's, and `yes` is in `run`'s, so it is in the union.
- 9: the extra regression files were added to the net (below).

## Commands and results
- Red first: `vitest run packages/server/test/cli-registry.test.ts` (before any code): `Tests  7 failed | 3 passed (10)`. First failure: `ENOENT: no such file or directory, scandir '...\src\cli\'`.
  - The two loader cases passed already, since `cli-command.ts` was written first.
  - The `--version` case passed too, since `--version` was already first.
- Green: `cli-registry.test.ts`: `Tests  10 passed (10)`.
- Regression net, all unchanged: `cli.test.ts serve.test.ts run-cli* m3-task-f-cli.test.ts opener* p29a2-display* p29d-display* run-start-checks* secrets*` gave `Test Files  16 passed (16)  Tests  343 passed | 1 skipped (344)`.
- `npm run typecheck`: 5 errors, none in S's files.
  - `session.ts(24,10)` `DENY_CHAT` not exported
  - `session.ts(295,59)` and `(348,15)` `fenceOn` not found
  - `test/chat-cap.test.ts(124,29)` and `(129,30)` `capUsd` unknown
  - All of these are M's files (mid-edit).
- `npm run lint`: clean (no output after `eslint .`).
- Guards (the five files):
  - green: `no-style-literal`, `no-memory-name`, `no-emdash`.
  - `no-provider-name`: 1 failed. The cause is `packages/server/src/approve-fence.ts:14` (`const PROTECTED =new Set(['.claude', ...])`, spacing changed). It is M's file; I did not touch it.
  - `no-kind-branch`: 0 hard hits, no `noReason`. Its non-hard hits are listed below.

## Break-its (each reverted, file hash identical after restore)
Break-it (c) is the review's version: it calls the loader before `--version` instead of the plan's text.
- (a) `export const command` -> `const command` in `cli/check.ts`: "every file exports one command, and the names are unique" FAILED (`cli/check.ts exports no command.`). "usage > holds every usage line" failed too.
- (b) `if (lone || !ask)` -> `if (!ask)` (unknown words go to `ask`): "one plain unknown word prints usage and the ask hint, and asks nothing" FAILED (`expected 7 to be 1`). Run with `cli-registry.test.ts` only, as the review says.
- (c) `await loadCommands(commandsDir)` before the `--version` check: "--version > prints the version and never reads the folder" FAILED (`cli/broken.js exports no command.`).
- Final run after the last restore: 10 passed.

## No-kind-branch lines (old text -> new text, for the orchestrator's allow list)
Stale (they were in `cli.ts` and are gone):
- `model in cli.ts: return { engine: engineOf({ provider: r.provider, ...}) ...}` (moved to `cli/run.ts`, same text)
- `run in cli.ts: if (cmd === 'run' && (pos[0] || typeof flags.resume === 'string')) {` (gone; replaced by `name: 'run',` in `cli/run.ts`)
- `stop in cli.ts: stop?: Promise<void>;` (moved to `cli-command.ts`)
- `stop in cli.ts: stop: io.stop ?? new Promise<void>((resolve) => {` (moved to `cli/serve.ts`)

New (S's):
- `stop in cli/serve.ts: export function serveOptions(c: CliCtx): Omit<ServeOptions, 'stop' | 'open' | 'port'> {`
- `stop in cli/serve.ts: stop: io.stop ?? new Promise<void>((resolve) => {`
- `stop in cli-command.ts: stop?: Promise<void>;`
- `run in cli/run.ts: name: 'run',`
- `model in cli/run.ts: return { engine: engineOf({ provider: r.provider, ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}), settings, ...cb }), ...(r.model ? { model: r.model } : {}), fullDetail: sendsFromReins(mods, r.provider) };`

The `session.ts` and `server.ts` hits in the same output are M's.

## Browser tests
None owned by S, so nothing for the orchestrator to run beyond the gate.

## Deviations
- `CliCtx` gains `usage(): number`. It prints USAGE on stderr and returns 1. Commands use it when their own words are missing (`reins check` with no file), which keeps today's behaviour (full USAGE, exit 1) with no sentinel return value. H, U and P may use it.
- `Io` and `CliCtx` also gain `cwd` (review finding 1).
- `order` values: `open` 0, `run` 100, `check` 110, `print` 120, `doctor` 130, the `--version` line 140 (added in `cli.ts`, since it has no command), `serve` 150. The slots 1 to 99 are free for `ask`, `history`, `undo`, `parallel` and `status`, so USAGE reads like the README block.
- The `main` code moved with only these changes: `process.cwd()` -> `c.cwd`, and `io`/`err`/`out` read from the ctx. The `run` SIGINT handler is unchanged (`process.on('SIGINT')`).

## Not checked
- Build, `dist/cli/` loading, and the packed install (orchestrator).
- The planted-file tests use `.js` plus a `package.json` of type module under vitest; they pass here, and I have not run them under another loader.
- Typecheck and the `no-provider-name` guard were red only because of M's in-progress files. I could not confirm they go green once M finishes.
