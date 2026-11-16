# W12 task H report (host, terminal, ask)

## Files (git status --short, only mine)
```
 M packages/server/src/serve.ts            (+32 -14)
?? packages/server/src/cli-host.ts
?? packages/server/src/cli-terminal.ts
?? packages/server/src/cli/ask.ts
?? packages/server/test/cli-ask.test.ts
?? packages/server/test/cli-host.test.ts
```
All six files are CRLF with no BOM (the repo's convention). No U+2014 or U+2013 in any of them. No git add, commit, stash or checkout was run.

## Commands and results
Shell note: the session shell is PowerShell, so `/d/nodejs/node` does not exist. I used `(Get-Command node).Source` (D:\nodejs\node.exe) and npm's `npm-cli.js` through it.

| Command | Result |
|---|---|
| `npm run typecheck` | clean (no output after the script header) |
| `npm run lint` | clean |
| vitest: no-style-literal, no-memory-name, no-provider-name, no-emdash | green (5 of 7 files passed) |
| vitest: no-kind-branch (in two projects, `server` and `core-copy`) | red, see "no-kind-branch hits" below. 0 hard, 0 stale, 0 noReason; 5 non-hard `bad` lines, all mine and expected |
| `cli-host.test.ts` + `cli-ask.test.ts` | 2 files, 22 tests passed |
| `serve.test.ts` + `cli.test.ts` + `cli-registry.test.ts` | 3 files, 22 tests passed |

## Tests I saw fail first
- Both new files first failed on the missing modules: `Cannot find module '../src/cli-host.js'` and `Cannot find module '../src/cli-terminal.js' imported from .../cli-ask.test.ts` (Test Files 2 failed, no tests).
- After the code: one real failure in `cli-host.test.ts`. It was my wrong count (`expected 2 to be greater than 2`, requests seen by the fetch spy). The in-process host needs no probe request, so the test now asserts `>= 2` plus a stream URL with `only=`.
- One real failure in `cli-ask.test.ts`: the Ctrl-C test waited for the word `Allow`, but the question prints its plain words instead. It now waits for `[y / n`.
- One unhandled `fetch failed (ECONNRESET)`: the stop card POST can be cut by the 2nd Ctrl-C closing the server. Fixed with a `.catch` in `cli/ask.ts`.

## Break-its (each: mutate, named test fails, restore, file byte-identical by SHA-256)
| Mutation | Test that failed |
|---|---|
| non-TTY asker reads stdin (`!c.io.tty ||` removed in `askLine`) | `with no terminal it never waits ...` |
| `--yes` sent as `autoApprove: true` | `--yes goes as the fence on the chat ...` (`[ { autoApprove: true } ]` not `[ { approve: 'fence' } ]`) |
| `release()` without its wait (`break;`) | `cli-host` `release() waits while another client has a stream open ...` and `cli-ask` `a second run while the first is going ...` (timed out) |
| drop the `running` catch in `connect` | `two at once in one process ...` |
| drop the `sessionId` filter only | stub case `answers each kind for the user ... leaves the question of another chat alone` |
| drop `only` only | NOT caught by the app-chat test, on purpose: the `sessionId` filter and the `ts >= since` filter still stand. Three layers, any one holds |
| drop `sessionId` filter and `only` (as the plan says) | `an open question of an app chat ... is not answered` (an answer row appears) |
| 2nd Ctrl-C leaves without waiting for the close (also in the `finally`) | `Ctrl-C twice ...` (no `point` row) |
| `?token=` appended to the URL | `the token is sent only as a Bearer header` |

Honest note on the 2nd Ctrl-C break-it: mutating only the `.then(() => leave(130))` is not enough to fail it, because the `finally` in `cli/ask.ts` also awaits `host.close()`. The `finally` is a second guard. The mutation that bites removes both.

## Design as built
- `serve.ts`: `hostServer(o: Omit<ServeOptions,'stop'|'open'>): Promise<Hosted>`. It opens the store, calls `startServer` with the old options, and on a throw (the `running` race) closes the store and rethrows. Its `close()` is idempotent (server, then store). `runServe` keeps its signature and calls `hostServer`. `ServeOptions.stop` stays required, so the existing allow-list line `stop: Promise<void>;` does not move.
- `cli-host.ts`: `Host` and `connect` as the review's contract (finding 3). `connect` returns `Host | 'none' | 'dead'`. 'dead' means the does-not-answer words are already printed. Bearer header only; `release()` as spec 1.
- `cli-terminal.ts`: `askLine(c, prompt, signal?)` and `watch(host, c, sessionIds, { since, label?, signal? })`.
- `cli/ask.ts`: spec 3.4 in order, `order: 10`, `booleans: ['yes']`; no words prints USAGE and exits 1 (finding 12); the Ctrl-C table of spec 1 as built; exit 0 on `turn_ended`, 1 otherwise, 130 after Ctrl-C.

## Deviations (small, all inside my files)
1. `connect` takes a test option `appDir` (the plan names only `retryMs` and `stepMs`). The host-serves-the-app test cannot reach `serveOptions`' fixed URLs any other way.
2. `watch` takes an optional `signal` (aborts it with `last: 'stopped'`) and `askLine` an optional `signal` (cancels a pending line read). Without it a TTY run would sit on stdin after Ctrl-C had stopped the question, and the process would not exit.
3. `watch` prints and answers only rows with `ts >= since`, besides the `sessionId` filter and `only`. It prints `Cost: $x.xxxx` (or `Cost: at least $...` when a cost is unknown) at the end, from `spentOf`.
4. `release()` waits about 100 ms (or `stepMs` if smaller) after closing the CLI's own stream before it first reads `active()`, so the server's own just-closed stream is not shown as "the app is open".
5. `cli-ask.test.ts` uses a script-less approach to `--yes`: the plan's cases "in-folder edit approved by fence / off-list command refused with DENY_CHAT / trust not answered by the fence" are M's server-side cases and use a test engine. With the fake claude fixtures I could not script an off-list shell command. H's test therefore checks what H owns: `--yes` goes as `{ approve: 'fence' }` and never `autoApprove`, the fence words print once, the in-folder edit of the approval fixture is allowed (fake log: `allow`) and nothing is answered "for you".
6. Spec case "`--cap 0.001` stops at the limit with the stop words" cannot happen with one message: `capCheck` runs before the reply with $0 spent, so the first reply always runs. I test what H owns: `--cap` is sent as `{ capUsd }` in one settings call, and a bad value (`0`, `abc`, none) exits 1 with the words and starts nothing. The `usd` question answered `stop` with no terminal is tested through `watch` with a stub host. The stop words themselves are M's (`chat-cap.test.ts`).
7. Spec case "`reins status` (a command word) is not taken as a prompt" needs U's `status.ts`; not testable in wave 2. `reins ask status` being a prompt is tested.

## no-kind-branch hits (non-hard; the orchestrator adds these exact lines)
```
stop    packages/server/src/cli/ask.ts       if (sid) void host.call('POST', `/api/sessions/${sid}/card`, { kind: 'stop', text: '' }).catch(() => undefined);
approve packages/server/src/cli/ask.ts       const set = await host.call<{ error?: string }>('POST', `/api/sessions/${sid}/settings`, { ...(cap !== undefined ? { capUsd: cap } : {}), ...(c.flags.yes === true ? { approve: 'fence' } : {}) });
stop    packages/server/src/cli-terminal.ts  return 'stop';
say     packages/server/src/cli-terminal.ts  } else if (r.type === 'say' || r.type === 'note') {
stop    packages/server/src/serve.ts         export async function hostServer(o: Omit<ServeOptions, 'stop' | 'open'>): Promise<Hosted> {
```
- No `'gate'` line this time: the non-TTY answer for a gate is the same `'stop'` return.
- Changed or moved allowed lines: none. `serve.ts` `stop: Promise<void>;` is untouched (still allowed).
- Hard hits: none.

## Browser tests the orchestrator must run
None changed by H. Nothing in `packages/app` or any `*.browser.test.ts` was touched. Existing browser tests that go through `reins serve` or `startServer` are unaffected by `hostServer` (same options).

## Could not check
- Real Windows Terminal and Git Bash behaviour (`isTTY`, Ctrl-C reaching node, spec 6.5 timing). All Ctrl-C tests go through `io.onInterrupt`. The 3rd Ctrl-C and the 2nd in `release()` call `process.exit(130)` and are not covered by a test.
- The packed smoke (`scripts/packed-smoke.mjs`) and the built `dist/cli.js` (no build was run).
- A real-world run time of an own-host command: each `main` call in the tests takes about 5 s (the memory lane's wait at `close()`, as the spec predicted).
- Sibling tasks' typecheck and lint errors: none were seen, so none are listed.

ready for gate
