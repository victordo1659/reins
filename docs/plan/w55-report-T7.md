# W55 T7 report: wiring

## What changed

All paths are under `packages/server`.

- `src/session.ts`: `MakeEngine` takes `onCall`, `SessionDeps.onCall` gets a `ChatCall`. One helper, `callsOf(who, joins, sized)`, is used at all engine sites: chat or scheduled (the only one with a size), step (the default of `openSubagent`), helper (not joining in the background), review, side question, learn.
- `src/usage-live.ts` (new): the live figure of each chat as a small module with no server in it, and `unknownModel`.
- `src/server.ts`: each call goes into the table and the live figure; `call` events after `replay_done` and on change, with the `only` check; `GET /api/usage`; the catalog in the run checks and in `deps.priced`; a price refresh (once an hour at most) for a model nobody lists; the backfill starts after boot and is stopped and awaited on close.
- `src/cli/run.ts`: the saved catalog (no fetch) for prices and checks; calls go into the table with `who: 'step'` and no chat.
- `test/usage-wire.test.ts` (new).

`usage-types.ts` was used as it is. No POST prices route (lead fix).

## Tests

`usage-wire.test.ts`: 15 of 15 pass, last run with the normal config.

All 15 were seen failing first, each on its own, against an empty stub of `usage-live.ts` and before any wiring. The check that no new kind of saved row appears is a guard inside the first test.

Both typechecks pass (the server one was run again at the end). eslint on the changed files is clean.

Other files run, one at a time, all pass:

| File | Passed |
|---|---|
| server | 37 |
| session | 145 |
| session-helpers | 11 |
| helpers-background | 8 |
| session-review | 28 |
| session-learn-when | 17 |
| session-goal | 10 |
| session-tracks | 11 |
| session-usd-room | 4 |
| session-parallel | 8 |
| cli | 8 |
| cli-host | 9 |
| discord-bridge | 27 |
| boot-loop | 7 |
| usage-backfill | 13 |
| usage-table | 15 |
| model-fill | 9 |

The machine was at full load from other sessions. Many runs hit the 10 s limits (pack loading in `beforeAll`, `until`). The runs above used a temporary config with longer hook and test limits, now deleted. Two commands passed the 10 minute limit and the tool moved them to the background; I waited for both.

## Failures left

I ran the first three against a clean copy of HEAD (made with `git archive`, deleted afterwards). They fail there too.

| File | Result here | On the clean copy |
|---|---|---|
| session-learn | 1 fails: the test expects cost rows without `by: 'learn'` | the same test fails |
| discord-outbound | 4, 8 and 5 failures in different runs | 5 fail |
| discord-server | 2 or 3 time out | the same 3 time out |
| run-start-checks | 1 fails: the removed-key subagent test | not run on the copy; T3 reported the same one |
| hook-impl | "the same hook in a chat" times out at 10 s | not run on the copy; it passed here with a 60 s wait (26 s run), so it is load. The test file is back as it was |

## Done differently

- The live figure is in its own file, `usage-live.ts`, so its rules can be tested without a server.
- A side call in an idle chat (a tool the owner clicked) goes into the table but not into the live figure, since no turn would take it off again.
- A `turn_ended` with no cost drops the held figure. One with a cost also clears the "no price" mark on what is left.
- A `usage` or `compacted` row removes the held size, so a later side call cannot bring an old size back.
- `reins run` rows also carry the folder.

## Not tested

- The catalog in `deps.priced`, in the server's run checks and in `reins run`, and the call to `refresh` for an unknown model (the test for "unknown" is tested, the call is not).
- `who: 'step'` for a playbook step inside a chat (only `reins run` is tested).
- The other `session-*`, `cli-*` and `discord-*` files were not run.
- No build and no browser test (T8).

## For the lead: `no-kind-branch.allow.json`

`no-kind-branch.test.ts` fails until the list is synced. From this task:

- New: 2 lines in `server.ts` (`done`, `now`, both in `usageApi`), 1 in `cli/run.ts` (`model`), 3 in `session.ts` (`model` twice, `review`), 3 in `usage-live.ts` (`model` twice, `review`).
- Stale: the old forms of 2 `session.ts` lines and 1 `cli/run.ts` line.

The two new files have LF line ends (the Write tool writes LF). The edited files keep CRLF. Nothing is committed.
