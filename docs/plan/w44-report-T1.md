# W44 T1 report: a job's own approval rule (server)

## Files changed
- `packages/server/src/mods/scheduler/jobs.ts`: `autoApprove?: boolean` on `Job`, in `KEYS`, a boolean check, refused for `by: 'agent'`, new `approve` words.
- `packages/server/src/mods/scheduler/api.ts`: `autoApprove` is a user-only field (with `provider`, `model`, `effort`), cleared by `null`, kept when the agent saves. `run` answers `{ ok: true, sessionId }`.
- `packages/server/src/mods/scheduler/run.ts`: `launch` and `runNow` return `{ sessionId } | { error }`. `end` calls `host.release?.(sessionId)` (the run ending ends the rule).
- `packages/server/src/mods/scheduler/tool.ts`: the agent's `run` refuses a job with `autoApprove: true` ("a person must press Run now"). No schema change.
- `packages/server/src/mods/types.ts`: optional `release?(id)` on `SchedulerHost` (not in the plan's table; no other wave 1 task owns it).
- `packages/server/src/session.ts`: `chatAuto` read once from the newest `settings` row holding it. `autoOn = () => chatAuto ?? global`. New `globalAuto()` used only by the trust branch of `autoAnswer`. `settings({ chatAuto })` logs a row and never calls `putSetting`. `chatAuto: null` ends the rule and writes nothing if none is set.
- `packages/server/src/server.ts`: `startChat` sets `chatAuto` after `create`. New `takeOver()` runs before the `message`, `answer`, `card`, `run`, `resume`, `template` and `goal` actions on both the HTTP route and the channel path, and logs `chatAuto: null`. `release` on the scheduler host. Comment at the host fixed.
- `packages/server/src/mods/README.md` (the plan's `mods/README.md:671`): one sentence on the rule.
- `packages/core/test/no-kind-branch.allow.json`: synced with the helper (the lead takes either side on merge).
- Tests: `cron-jobs`, `cron-api`, `cron-tool`, `cron-server`.

## Tests run
- `cron-jobs` 27, `cron-api` 10, `cron-tool` 12, `cron-server` 31: all pass.
- Other `cron-*` (deliver 12, scan 17, schedule 16, wire 4): pass.
- Guards: `packages/core/test/no-*.test.ts` and `packages/server/test/no-*.test.ts` pass, and `no-kind-branch` passes (30 across both projects) after the allow-list sync. `tokens.test.ts` 51 pass.
- `tsc --noEmit` on `.` and on `packages/app`: clean. eslint on the changed files: clean.
- App tests were not run: no app code changed. The app already ignores a `settings` row with only `chatAuto` (`state.ts:86-91` reads known fields only; `hidden.ts` hides `settings`).

**Failed before my change:** I did not see the new tests fail first. I wrote them, then the code, then ran them. They are new tests on fields that did not exist, so they cannot have passed before, but I did not run them against the old code.

## Done differently, and why
- Plan test 5 (job chat opened again after a restart still runs with no card) conflicts with lead fix 1. After a restart the scheduler's `recover()` ends the live run ("Reins closed during the run"), and the run ending ends the rule. So the server test checks the rows `[true, null]`. The "rule is read again from the log" part is covered at session level in `cron-tool.test.ts` (open a second session on the same store, a tool call is allowed with no card).
- `runNow` now returns an object, so the one existing assertion in `cron-server.test.ts` (`'The last run is still going.'`) and the `runNow` stub in `cron-api.test.ts` changed to match. The plan asked for that return type.
- Plan test 6 (a `chatAuto` sent over HTTP changes nothing) already passed before, as the review said, because the route picks fields.
- The agent's `run` refusal covers only `autoApprove: true`. A job set to `false` or none is still runnable by the agent.
- Not done here (the lead's list, not T1's files): a Stop from Running recorded as `stopped`.
- Allow-list helper: piped from PowerShell it saw wrapped lines and changed nothing. It worked through `cmd /c "... | python ..."`.
