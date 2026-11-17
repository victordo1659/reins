# W12 plan review (docs/plan/2026-11-16-w12-cli-plan.md)

Read-only review on feat/w12-cli (0fce5b9), against the revised spec and the code. I opened every file:line cited below. The brief names tasks A to E, but the plan has six tasks: S, M, D, H, U and P. This review uses the plan's names.

## Verdict: APPROVE WITH CHANGES

Every spec item and every applied review finding (F1 to F24) maps to one task. The file lists are disjoint, and no later wave edits an earlier wave's file. But six defects would make builders fail or damage the shared worktree: findings 1 to 6. Fix those in the plan before wave 1 starts.

---

## Findings

### 1. HIGH: no cwd seam, so H, U and P tests would run jobs and `reins undo` in the shared repo
- Spec 3.4 sends `cwd: process.cwd()`. `Io` and `CliCtx` (spec 8) have no cwd.
- Under vitest, `process.cwd()` is the repo root. The fake writes its file into the process cwd (`fake-claude.mjs:236`), and the session takes restore points of that folder (`session.ts:1147`).
- So `cli-ask.test.ts` would write files into `E:\coding\reins-wt-w12`, where three builders are working. `cli-undo.test.ts` would then put the repo's files back. The fake's `when.write` also writes there.

**Edit, S step 2:** add `cwd?: string` to `Io` and `cwd: string` to `CliCtx`, set as `io.cwd ?? process.cwd()`. Every new command uses `c.cwd`, never `process.cwd()`.

**Edit, Rules for every builder (new bullet):** "Every test that calls `main` passes `cwd: <fakeSetup().dir or a temp dir>` and `env: { ...process.env, REINS_HOME: <temp>, REINS_CLAUDE: FAKE_CLAUDE }`. No test reaches the real `~/.reins` or the repo folder."

### 2. HIGH: `cli-registry.test.ts` cannot plant files, so break-its S(b) and S(c) do not fail
`main` reads the fixed folder `./cli/` (plan step 4). That leaves the planted spy `ask.ts`, the duplicate `check` and the broken file in a temp copy no way to reach `main`. Two things follow:
- Break-it (c) can never fail. It says "import the loader before the `--version` check", but a static import loads nothing.
- A builder may plant the files in the real `src/cli/` instead, which every other builder's tests read.

**Edit, S step 2/4:** `export async function main(argv: string[], io: Io, commandsDir = fileURLToPath(new URL('./cli/', import.meta.url)))`. The default keeps today's callers unchanged (`cli.test.ts:19`, `desktop/main.mjs:79`). Add to step 1: "planted files are self-contained (no imports), written to `fs.mkdtempSync` folders, and passed as `commandsDir`."

**Edit, S break-its:**
- (c) becomes: "call `loadCommands(commandsDir)` before the `--version` check: the planted-broken-file case fails."
- (b): delete "and `cli.test.ts` 'prints usage for an unknown command' fails". In wave 1 there is no `ask.ts`, so that test still passes. After H, the mutation would start a host on the developer's real `~/.reins` (`cli.test.ts:19` passes `process.env` with no `REINS_HOME`). Run (b) with `cli-registry.test.ts` only.

**Edit, S step 4:** "When no `ask` command is registered (wave 1), a prompt prints USAGE plus the ask hint and exits 1."

### 3. HIGH: U and P code against H's API, but the plan never writes it down
H's step 2 names only `call`, `rows`, `own`, `release` and `close`. It gives no return types. It also never says:
- how `connect` reports the "does not answer" case, which `status.ts` must map to exit 1 (spec 5);
- which asker U uses for `Put these files back? [y / n]` and P uses for `Save them in git now?` and `Merge now?`.

**Edit, H section, new "Contract (U and P code against this exactly)":**
```ts
// cli-host.ts
export interface Host {
  own: boolean; url: string;
  call<T = any>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<{ status: number; json: T }>; // never throws on 4xx/5xx
  rows(only: string[], onRow: (r: LogRow) => void, after?: Record<string, number>): () => void;                   // returns stop
  release(): Promise<void>; close(): Promise<void>;
}
export function connect(c: CliCtx, o: { start: boolean; retryMs?: number; stepMs?: number }): Promise<Host | 'none' | 'dead'>;
// 'none': no server and start false. 'dead': the does-not-answer words are already printed; the caller returns 1.
// cli-terminal.ts
export function askLine(c: CliCtx, prompt: string): Promise<string | null>; // TTY: one stdin line; non-TTY: null, stdin never read
export function watch(host: Host, c: CliCtx, sessionIds: string[], o: { since: number; label?: (sessionId: string) => string }): Promise<{ last: 'turn_ended' | 'turn_failed' | 'stopped' }>;
// since: Date.now() taken before POST message; resolves on each session's first `status: idle` row with ts >= since.
```
**Edit, U step 2:** name the routes. History reads `GET /api/sessions/<id>/log` (returns `{ rows }`, `server.ts:1301-1304`). Undo previews with `GET /api/sessions/<id>/restore?point=<pid>&to=before` (`server.ts:1368`).

### 4. HIGH: value imports from `@reins/server/*` do not resolve in the app
- `@reins/server/*` exists only in `packages/app/tsconfig.json:10` `paths`. That is for types only.
- `packages/app/vite.config.ts` has no alias, and `vitest.config.ts:7` aliases only `@reins/core`.
- Every existing `@reins/server/...` import in the app is `import type`. App code that needs a server value uses a relative path (`timeChips.ts:3`: `import { sessionTimings, ... } from '../../server/src/timings.js'`).
- U step 2's `'@reins/server/restore-words.js'` would therefore break `npm run build` and the app tests. So would P's re-export and U's `agentState` import.

**Edit:**
- U step 2: `import { fileWords } from '../../server/src/restore-words.js'`.
- U step 4: `import { agentState } from '../../server/src/agents.js'`.
- P step 2: `export { PLAIN_CAP_USD, specFromLines, type PlainSpec } from '../../server/src/parallel-plain.js';`

### 5. HIGH: `fileWords` cannot move verbatim
It sits at `RestorePreview.tsx:12-18`, not `:12-25`. It also calls `clock` from `./rows/point.js` (`point.tsx:16`), and server code cannot import app code.

**Edit, U step 2:** "move `RestorePreview.tsx:12-18` and a local copy of `clock` (`point.tsx:16`, with its `two` helper) into `restore-words.ts`. Change no words. `point.tsx` keeps its own `clock`, since it is not U's file."

### 6. HIGH: the new Safety field would break `settings.browser.test.ts`
`settings.browser.test.ts:201` asserts that no spinbutton is visible before "More" is unfolded (`:202`). M does not own that test, and O2 runs it after wave 1. A number field in the section's main area (`RestoreSettings.tsx:67-68`) fails it.

**Edit, M step 6:** "put `Stop each chat at $` and its hint inside `more` (`RestoreSettings.tsx:41-65`), as its own `<label className="ffield">` with `type="number" step="0.01" min="0"`. Do not add it to `NUMBERS`: no seconds conversion, and decimals are allowed." M step 7: "the browser case unfolds `smore` first, as `settings.browser.test.ts:202` does."

### 7. MEDIUM: P needs a file it does not own
`ParallelStart.tsx` reads the preview through `RunPreview` (`api.ts:66`), which has no `check` field.

**Edit, P Files:** add `packages/app/src/api.ts` (line 66 only: add `check?: string` to the first union member).

**Edit, P step 4:**
- delete the `/api/check` effect (`ParallelStart.tsx:80-85`), `checkOf` (`:48`) and the `CheckInfo` import (`:6`);
- in the preview `.then` (`:98-105`), call `setCheck(r.check)` when `'spec' in r && r.check !== check`.

Also delete `packages/app/test/ParallelStart` from P's second test line, because no file matches it. `ParallelStart` is covered only by `parallel-plain.browser.test.ts` in O2.

### 8. MEDIUM: the allow-list reports miss lines whose allow entries change
The reports list only new hits. These planned edits change or move lines that are already allowed:
- `session.ts:1356` `function settings(p: { ... model?: string; ... }): Ack {` (allow list under `model`). M adds `capUsd?`/`approve?`, which changes the line and adds an `approve` hit.
- `server.ts:114` `interface Body` line (allowed `model`). **Edit, M step 4:** "add `capUsd?: unknown; approve?: unknown;` to `server.ts:115`, not `:114`."
- `serve.ts:22` `stop: Promise<void>;` (allowed `stop`) changes if H makes `stop` optional for `hostServer`.
- `app/src/parallelPlain.ts` has four allowed lines (allow json `:51-54` approve, `:395-398` gate). They move to `server/src/parallel-plain.ts`. P's Done lists none of them.
- New hits that no Done line lists:
  - H: `'stop'` in `cli/ask.ts` (the stop card) and in `cli-terminal.ts` (the non-TTY `stop` answer);
  - M: `'stop'` in `capCheck`'s answer branch;
  - P: `'done'` (and `phase:`) in `cli/parallel.ts`'s phase poll.

**Edits:**
- Rules, line 15: "every non-hard hit in your files, AND every allow-list line your edit changed, moved or removed (old text -> new text)".
- P Done: list the four moved lines and the phase lines.
- H Done: add the `stop` lines and `serve.ts:22` if changed.
- O1 bullet 2: "add the `bad` lines the reports list, delete the `stale` lines the scan prints, re-run until green".

### 9. MEDIUM: the regression nets are too narrow
- S: seven more test files call `main`: `opener`, `p29a2-display`, `p29d-display`, `run-start-checks`, `secrets`, `secrets-round2` and `secrets-round3`. They cover redaction and the bare/run paths S moves. Add them to S's second line.
- M edits `session.ts` and `server.ts`, which nearly every server test goes through. Its net leaves out `drive`, `p29*-money`, `stream` and the `m3-task-*-pin` tests (their expected JSON pins whole logs). A regression would surface only at O3, after waves 2 and 3 have built on it.

**Edits:**
- M second line: `npx vitest run --project server --project app --exclude "**/*.browser.test.ts"`.
- O1: add `npx vitest run --exclude "**/*.browser.test.ts"; if ($LASTEXITCODE) { exit $LASTEXITCODE }` after the guards, every wave.

### 10. MEDIUM: the wave 1 to wave 2 types are not exact
`ServeOptions` requires `stop`, `out` and `err` (`serve.ts:20-22`), and `serveOptions` is consumed in a later wave.

**Edit, S step 3:** `export function serveOptions(c: CliCtx): Omit<ServeOptions, 'stop' | 'open' | 'port'>`, with the appDir URLs written out as `['../../app/', '../../../app/dist/']`.

**Edit, H step 2:** `hostServer(o: Omit<ServeOptions, 'stop' | 'open'>): Promise<{ url: string; port: number; token: string; close(): Promise<void>; active(): Active }>`. When `startServer` throws (the `running` race, `server.ts:1505-1510`), `hostServer` closes its store and rethrows. `runServe` keeps its `finally { store.close() }`.

**Edit, M step 4:** "export `type Active` from `server.ts`".

### 11. MEDIUM: three break-its would not fail
- U "`agentState` drops `open > 0`": an open question always comes with `status: 'waiting'`, both in the app test (`agents.test.ts:28-29`) and on the server (`session.ts:265-270`). Neither `cli-status` nor `agents.test` fails. **Edit, U step 3:** add `expect(agentState('idle', 1)).toBe('need')` to `cli-status.test.ts`.
- M (i) "log `approve` in the settings row instead of `ownFence`": logging alone changes no behaviour. **Edit:** "make `fenceOn()` read the newest settings row's `approve` instead of `ownFence`: 'fence gone after the job' fails."
- D (plan line 129) contradicts O3 (line 253). `files` lists `dist` (`packages/server/package.json:8`), so there is no `dist/cli` entry to remove. Removing `dist` makes the smoke fail trivially at spawn, which proves nothing about discovery. **Edit:**
  - delete line 129;
  - O3 bullet: "`Remove-Item -Recurse -Force "$t\g\node_modules\reins-ai\dist\cli"`; re-run the packed-smoke line; it must exit 1 at `doctor --no-probe` (`--version` is the fast path and never reads the folder)."

### 12. MEDIUM: the dispatch contract from S to H leaves out what `ask` receives
**Edit, S step 4:**
- A bare prompt runs `ask` with `pos` = every positional word in argv, `argv[0]` included, and flags parsed from the whole argv.
- `reins ask ...` gets the positionals after `ask`.
- `booleans` includes `yes`.

**Edit, H step 4:** "`ask` with no prompt words (e.g. `reins --cap 5`) prints USAGE and exits 1."

### 13. LOW: nobody owns the Git Bash follow-up
Spec 3.3 adds ` (Git Bash: run through winpty, or use Windows Terminal)` only if the O3 measure shows `isTTY` false. O3 runs after wave 3, and `cli-terminal.ts` is H's file.

**Edit, O3 measures bullet:** "If Git Bash reads non-TTY: a one-line H follow-up appends the hint in `cli-terminal.ts`, then `cli-ask.test.ts` and the gate re-run, before merge."

### 14. LOW: Task R's README text is not exact
`README.md:20` has backticks. **Edit, R:** keep `` It needs **Node 22.12+**. Run `reins doctor` to check. `` and delete only the sentence before it.

---

## Checks with no finding
- **Disjoint files:** every source and test file belongs to exactly one task. No later wave edits an earlier wave's file. H does not need `cli.ts` or `cli-command.ts`, and U and P need no M file.
- **App views:** M's new `view.open` does not clash with the app's derived `Sess.open`, because `loadSessions` picks fields one by one (`app/src/state.ts:44-45`).
- **Existing usdRoom tests:** `session-usd-room.test.ts:61-90` stays green, because it passes no `deps.priced`, so `chatRoom()` is `undefined`. M must not default `priced` to true.
- **Restore settings test:** `restore-routes.test.ts:179` is the only pin of the settings body. `app/test/safety.test.ts` does not read it.
- **Names in commands and tests:**
  - Every vitest file named in the plan's commands exists, apart from the new ones and the `ParallelStart` filter (finding 7).
  - `packages/core/test/no-emdash.test.ts` does not exist, as the plan says.
  - The `/api/stream?token=` fallback (`server.ts:1459`) is what H's break-it targets.
- **Lock race:** `runningLock`/`takeLock` (`lock.ts:22-66`) and `startServer`'s check-then-lock (`server.ts:1472-1512`) make the in-process two-at-once case deterministic. Exactly one host takes the lock, and the other throws `running`.
- **Shipping `dist/cli/`:** `files: ["dist", ...]` and `tsconfig.build.json` `include: ["src/**/*"]` ship it. The loader's `.js`/`.ts`, not-`.d.ts` rule skips `.map` files. The desktop app imports `stage/server/dist/cli.js` (`desktop/main.mjs:44`) and calls `main([], ...)`, which the default `commandsDir` keeps working.
- **CI:** the Linux `$CLI` (`.gitlab-ci.yml:77`), Windows `$cliPath` (`:102`) and `Pop-Location` (`:104`) match spec 6.3. Both `changes:` lists are at `:131` and `:151`.
- **Publish (R):** the steps run as written in PowerShell 5.1. The versions are 0.3.0 for `packages/server` and `desktop` (`desktop/package-lock.json` exists). It installs from a clean folder, publishes the tested tarball, and confirms with the owner before publish, push and tag. Skipping steps 1 and 3 of `docs/release.md`, apart from the push and tag, matches `docs/release.md:12-41`.
