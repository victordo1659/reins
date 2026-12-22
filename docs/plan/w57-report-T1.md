# W57 T1: edit a message, server side

Done. Both typechecks and eslint on the changed files are clean. Nothing is committed.

## What changed

- `POST /message` takes `replaces: <seq>`. The new `message` row carries it. No row is changed or deleted.
- New `packages/server/src/live-rows.ts` (pure): `cutsOf`, `inCut`, `liveRows`.
- Conversation file (`loop/store.ts`, `loop/engine.ts`, core `fake-engine.ts`): `{"t":"mark","seq":N}` lines; `load()` takes the cuts, counts a cut line's cost and then skips it, before the summary check.
- `session.ts`:
  - Refusals (running, paused run, not a live message of the person, no mark) come before any write.
  - An edit's row is read back before it is shown. If it is not there: 409 "Reins could not save the edit, so nothing was changed. Try again."
  - `recut` is set with the row; `ensureEngine` drops the old or still opening engine and opens one that reads the cuts. `memFresh = !sid || cut`.
  - Background work started in the replaced part is stopped, and its waiting wakes are dropped.
  - The row holds `skills` (names) and `mark: true`.
- `server.ts`: any command in an edit is refused (400); `replaces` must be a whole number over 0.
- Readers that now use live rows: `settings.ts` (the three in the plan, and `modelWithoutWindow`; `settings` rows are kept in the window reads), `review.ts`, `agent-tools.ts`, `learn-signals.ts` (`collect`, `freeSignals`), `drafts.ts`, `chat-export.ts`.
- `CHANGELOG.md`: one entry, with the note on going back to an older Reins.

## For T4

- Row fields to read: `replaces`, `skills`, `mark`. A row without `mark: true` cannot be replaced.
- Refusals are 409 with the plan's words, or 400 for a command. Show `error` and keep the text.

## For the lead: `no-kind-branch.allow.json`

No lines needed. The guard passes (30 of 30).

## Tests

New `packages/server/test/message-edit.test.ts`: 19 tests, all pass. 17 were seen failing first. The two not seen failing:

- "keeps every old row byte for byte, the cost, and the known total": it guards old behaviour.
- "cuts from the replaced message up to the new one": the pure helper was written before the first run that could load the file.

The memory test passed at first for the wrong reason (turn 1's own history held the text). I made it stricter and saw it fail. The waiting-wake test first failed on a mistake in the test; it failed for the right reason after the fix.

Changed expectations, because rows now carry `mark: true`: three in `session.test.ts`, one in `exit.test.ts`, one in `session-media.test.ts`.

Run one file at a time, all passing:

| File | Passed |
|---|---|
| message-edit | 19 |
| no-kind-branch (core) | 30 |
| session | 145 |
| exit | 10 |
| session-media | 9 |
| loop-compact | 58 |
| p29b-compaction | 11 |
| loop-resume | 67 (1 skipped) |
| loop-resume-fix | 59 |
| loop-media-store | 16 |
| loop-media-engine | 9 |
| loop-calls | 8 |
| p29d-money | 18 |
| p29e-money | 9 |
| background-wake | 12 |
| background-routes | 4 |
| helpers-background | 8 |
| session-review | 28 |
| session-helpers | 12 |
| session-loader | 43 |
| session-skills | 6 |
| session-points | 27 |
| session-auto | 31 |
| session-parallel | 8 |
| session-learn-log | 11 |
| session-restore-bg | 9 |
| learn-signals | 17 |
| learned-routes | 14 |
| agent-tools-pure | 41 |
| chat-export | 11 |
| drafts-chat | 5 |
| settings | 39 |
| server | 37 |
| server-palette | 9 |
| provider-switch | 28 |
| recover | 13 |
| park-api | 20 |
| rules-live | 3 |
| m2-track-sessions | 2 |
| store-full-disk | 2 |

The full suite and browser tests were not run. `exit.test.ts` and `session-media.test.ts` were run after their one-line change.

## Done differently from the plan

- `server.ts` changes outside the `message` action: `dropWakes`, needed for lead fix 7 because the waiting wakes live there.
- `mark: true` only on what a person typed (not Reins' own, commands, templates or card messages). Tagged messages get it.
- Export hides the replaced messages but its total still counts their cost.
- `drafts.ts` has no new test of its own; it is one `liveRows` call.
- The two new files have LF line ends; `core.autocrlf` is true, so git stores and checks them out as usual. Edited files keep CRLF.
