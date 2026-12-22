# W58 final review

I read the code, plan and reports, with the `main` checkout as the baseline. I had no shell, so I ran no tests, no PowerShell and no `git diff`.

## 1. Blocking

**a. A damaged jobs file can still stop the server.** The code is the same on `main`, but this is gap 4b.
- **Wrong shape:** `readJobs` accepts any JSON list (`mods/scheduler/jobs.ts:39`). With `[{}]`, `recover()` throws at `run.ts:138`. `scheduler.start()` has no `try` (`server.ts:2790`), so the start fails while the port and lock are still held.
- **Any later throw:** the 1 s watch is a bare `setInterval` (`mods/scheduler/index.ts:28`, `server.ts:2432`). A locked file or a full disk there is an uncaught error, and the server ends. Only the 30 s tick is caught.
- **Read error:** a short read error counts as "broken", so a good file is moved away (`jobs.ts:41-43`).
- **Fix:**
  - Check that each job has an `id` and a `runs` list.
  - Move the file only when its content is bad.
  - Send errors from `watch` and `recover` through `failed` (`run.ts:127`).

**b. A save can still destroy the only copy of a key.**
- **Where:** `secrets.ts:60`, with `:43`.
- **What breaks:** `{"providers":{"x":"sk-..."}}` reads as no key for `x`. `keepBroken` sees a `providers` object and keeps no copy, so the next save drops the key.
- **Rare second path:** if the read at `:90` fails but the one at `:54` works, all other keys are lost.
- **Fix:** skip the copy only when every entry has a text `key`, and let `setKey` throw on any read error except "no such file".
- The log line itself holds no key.

**c. PowerShell output may be lost. Check this before the merge.**
- **Where:** `loop/shell.ts:140-141`.
- **Why:** every command now ends in `exit N`; the old script never did. I recall that PowerShell 5.1 holds back tables of plain objects for a moment, and `exit` can drop them. I could not confirm it, and no test covers it.
- **Check:** run `Get-Process | Select-Object -First 2 Name,Id` through `runShell`.
- **Fix if rows are missing:** let success end without `exit 0`, and flush the output before a failing `exit`.

**d. A closed terminal on macOS or Linux can kill the server before it parks.**
- **Where:** `cli.ts:92`, `cli/serve.ts:48`.
- **Why:** the hang-up handler first writes "Parking..." to the dead terminal. That gives `EIO`, but only `EPIPE` is ignored. This is from reading, not a run.
- **Fix:** also ignore `EIO`, and `EOF` for Windows pipes.

### Smaller points

- **Success that looks failed:**
  - `$ErrorActionPreference='SilentlyContinue'` on an earlier line, then a failed cmdlet last, gives exit 1. The check reads only the failing line (`shell.ts:141`). Fix: save `$ErrorActionPreference` in the added line and test it.
  - `robocopy a b; Remove-Item t -ea 0` with `t` missing gives robocopy's code. Name this limit in the comment.
- **Failure that looks like success:** I found only the limits already in the comment.
- **`$?` for the model:** unchanged. `$LASTEXITCODE` now starts at 0, not empty.
- **Jobs log:** `jobs.ts:44-46` logs the JSON parser's message, which can quote file text, and it is not redacted. Fix: write "it is not valid JSON".
- **Trace:** its writes are small and caught, and messages are redacted. I see no hang or slowdown.
  - If `runServe` throws after the trace starts, `finally` records "quit, asked" (`serve.ts:109`). Fix: record the error first.
  - A normal Windows shutdown with Fast Startup shows "no reason was written". The lead accepted this.
- **Closed console:** the server should live on when only the parent's pipe closes. On Windows it ends when its own console window closes, with the reason written. The desktop app has no pipe guard (`desktop/main.mjs:17`).

## 2. One failure, one row

| Area | Result |
|---|---|
| Parallel | One row per end. The agent is told of failures, and not woken for done or "stopped before the tasks started". |
| Jobs | One row per streak in the chat that made the job. |
| MCP, death under a call or while idle | One row. |
| MCP, restart fails | **No row, and the agent only hears "not available"** (`mcp/pool.ts:358`). Fix: add the slot's words to that error. |
| MCP, server that starts and dies each time | **A new row each time, with no limit** (`pool.ts:290`). Fix: stop after three deaths in 10 minutes, as Knowl does. |
| Knowl | **A row for every call while it is down** (`session.ts:2859`). Fix: remember the last words, and clear them after a call that works. |
| Playbooks | Said for a plain turn. **Still silent for a turn made from queued cards** (B's report). |

`pool.ts:244` also misses a full stop: "gave up Reins starts it again".

## 3. Prompt cuts

Nothing the agent needs is gone, and every MCP tool still loads by its full name. One sentence is now wrong for MCP tools: "Load by the name shown" (`finder.ts:418`). Fix: add "(an MCP tool with its prefix)".

## 4. Lead fixes

All are in the code, and the allow list has the new lines. One item is open: C asked for the `secrets-cli-env.test.ts` failure (501 from `/api/pick-folder`) to be checked on `main`. I found no record that it was.

## 5. Tests

**Prove too little**
- `loop-shell.test.ts:284`: has no object output and no silenced error on another line. Off Windows it passes without running; use `skip`.
- `last-run.test.ts:160`: runs `--version`, not a server, and only covers a closed pipe.
- `cron-api.test.ts:37,48`: covers text that does not parse and a failing tick, not a wrong shape or a failing watch.
- `memory-session.test.ts:116`: makes one call while memory is down, so it misses the repeated rows.
- `mcp-pool.test.ts:130`: has no restart that fails.
- `parallel-ended.test.ts`: B says three of the four were never properly seen failing.

**Can be deleted**
- One of the two cases at `last-run.test.ts:43`: the code ignores the only thing that differs.
- The `words` that `readJobs` returns: I found only a test using it.

**Not ready to merge: a damaged jobs file can stop the server, a save can still lose a key, a closed macOS or Linux terminal can kill it before it parks, and the PowerShell table output must be checked first.**