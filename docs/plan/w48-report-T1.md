# W48 T1 report

## Files changed
- `packages/server/src/park-address.ts` (new): `readLast(dir)`, `saveLast(dir, {port, token})` for `serve.last` (0o600, written under a temp name then renamed; a broken file reads as none).
- `packages/server/src/lock.ts`: `LockInfo.boot?`, `bootTime()`, `staleLock(file)`. A lock from another boot (more than 10 minutes apart) is stale even if its pid is alive; used by `takeLock` and `runningLock`. Locks with no `boot` are judged by pid alone.
- `packages/server/src/server.ts`: `startServer` takes `token?` and `fallback?`; falls back to a free port on EADDRINUSE or EACCES (Windows reserved ports) and returns `moved: {from, to}`; reads the old lock (`staleLock`) before `runningLock` and returns `sudden`; the lock now stores `boot`; `saveLast` after `takeLock` succeeds (only when `fallback`); `'start.atLogin'` in `RESTORE_KEYS`.
- `packages/server/src/serve.ts`: `hostServer` uses an explicit `--port` with no fallback (fails with "Port N is taken. Pick another with --port, or leave --port out."), else `readLast` port and token with fallback (first start ever: port 0). `Hosted` carries `moved` and `sudden`. `runServe` prints `Port <from> is taken, so Reins is on <to> now.`
- `packages/server/src/settings.ts`: `'start.atLogin'` (default false, boolean).
- `packages/server/test/park-address.test.ts` (new): (a) to (e), plus a bad-file read test, an explicit taken port test, lead fix 1 (`sudden`) and lead fix 11 (another boot).
- `packages/server/test/serve.test.ts`: one assertion changed from `toEqual` to `toMatchObject` because the lock file now also holds `boot`.

## Tests run (all pass)
- park-address 9/9, kinds-w32 51/51, lock 7/7, serve 4/4, cli-host 9/9, server 38/38 (run before the file move; the move only renamed an import).
- Guards: core no-kind-branch 30, no-style-literal 10; server no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3; app tokens 51. The allow list needed no change (allow-sync: removed 0, added 0).
- tsc (root and packages/app) clean; eslint on changed files clean. No app code changed, so app tests were not rerun beyond tokens.
- Which failed before my change: I wrote the code and then the tests in one pass, so I did not watch them fail first. (a) to (d) and the two lead-fix tests exercise things that did not exist before (`fallback`, `moved`, `sudden`, `boot`), so they could not have passed.

## Done differently
- `address.ts` is at `packages/server/src/park-address.ts`, not `mods/park/address.ts`. The loader treats every folder in `mods/` as a mod and needs a `mod.json`; T3 owns `mods/park/mod.json`, and without it `kinds-w32` failed ("park: mod.json is missing"). Only T1 imports it, so nothing else in the plan changes. It can move into `mods/park/` after T3 merges.
- `saveLast` runs only when `fallback` is on (no explicit `--port`), which is what makes (c) hold. An explicit port is never saved.
- Fallback also covers EACCES (review non-blocking 6). The first start ever still uses port 0, so it can land in the 49152+ range (review non-blocking 6, second point); not changed.
- `sudden` is returned on `Server` and `Hosted` for T4 to use; nothing in T1 reads it.
- Boot-time check uses `now - os.uptime()` with 10 minutes of slack, because that estimate drifts (ponytail comment in `lock.ts`).
