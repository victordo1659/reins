# W30 E: a full disk must not crash Reins

## Root
- Every chat-log row goes through `store.appendLog` (`packages/server/src/store.ts`). The session's `log` (`session.ts:327`) calls it with no guard, and `refresh` (the status row) runs from event callbacks nobody awaits. So one failed insert became an unhandled rejection and the process died.
- Other callers of `appendLog` in src: `recover.ts:17`, `server.ts:1291`. They go through the same store, so one fix covers all three.

## Fix (one place, `store.ts`)
- The insert is in a try/catch. On `ERR_SQLITE_ERROR` the row is dropped from the database but still returned (redacted, built as before). Other errors still throw.
- Warns once per session on stderr: "the chat log cannot be written (...). The work goes on, but this chat's history will have gaps."
- Counts dropped rows: new `store.droppedLogs()`.
- Why return the row: `reins ask` ends on the live `status: idle` row and exits 0 only if the last row is `turn_ended` (`cli-terminal.ts:121-132`, `ask.ts:140`). If dropped rows were also not broadcast, a finished turn would hang or exit 1.
- No chat note: a note is itself a log write to the same store, so it would fail too. Stderr only.

## Rows that carry state
- The log rows are not read to carry the next turn. The conversation file is separate, so a lost row costs history on reopen and a run's cost in `spentOf` (it reads `turn_ended` costs). It does not cost the turn in flight.
- `putEngineTotal` (cost total, `session.ts:977`, `1123`, `1159`, `1242`) is a different write (an update) and I did not change it. On a full disk it still throws. It is in the turn's path, so the turn ends with `turn_failed` and the error text (and with this fix that row is no longer fatal), not a crash. I did not test that path.
- Not fixed, losing the total is not safe to swallow: the next turn would count from a wrong base.

## CLI
- There is no `unhandledRejection` or `uncaughtException` handler anywhere in `packages/server/src`.
- `cli.ts:92`: a rejection out of `main` prints `reins: <message>` and sets exit 1. That path prints no cost line.
- I did not add a handler or a cost line on that path. It is outside the files named for this task. With the log fix, the full-disk crash no longer reaches it.

## Tests
- New `packages/server/test/store-full-disk.test.ts`. A second connection adds a trigger that makes every log insert fail with "database or disk is full".
  - Store: insert fails, row still returned with rising seq, 2 dropped, one warning, the database holds only the earlier row.
  - Session: a turn with a failing log finishes, live rows include `turn_ended` and end in `status: idle`, no unhandled rejection, one warning.
- Red check: with HEAD's `store.ts` put back (byte exact), both tests failed ("database or disk is full"). Restored; both pass.
- Run with `store-sessions.test.ts`: 12 of 12 pass.
- `tsc --noEmit` clean. eslint clean on the two changed files.

## Open
- The trigger raises code 19 (constraint), not 13 (full). The catch goes by `code === 'ERR_SQLITE_ERROR'`, so it covers both.
- A `reins ask` final cost line when the run ends early is not done.
