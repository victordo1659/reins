# W58 builder C: exit codes, jobs, prompt

## What changed

| Item | Change |
|---|---|
| Shell exit code | `BOOTSTRAP` ends as in plan 2.1. The comment names the limits, with the top-level `return` one. |
| Inbox and chat row | Failed when `failed`, or `exit` is there and not 0. The chat row says `Background b1 ended, exit 1` in the failed colour; `ended: exit 0` stays. |
| Jobs | `Job.from`, set only from the tool's `ctx.sessionId`; an update keeps it. A failed, stopped, skipped or missed run writes `host.watch` in that chat, once for a streak, not in the run's own chat. `reins_cron list` shows the why. |
| Schedule page | The words of a broken jobs file (kept in `jobs.ts` by folder) and of a failing tick come back as `problem` in `GET /api/cron`, go to `server.log` once, and show as an error line. A good tick clears the tick's words only. |
| Keys file | A broken `secrets.json` is copied to `secrets.json.bad-<time>` before a save, with a `server.log` line. If the file is there but cannot be read, the save now throws and replaces nothing. |
| Discord | A message Reins fails to take gets `Reins could not take this message. Send it again.` A file that cannot be read or sent gets `The file <name> could not be sent.` |
| Prompt | MCP names are listed one line per server, prefix once. The tool names are gone from the first line. No bare-name loading (lead fix C4). `BUDGET` is 8893. |

## Tests

Seen failing first, then passing:

| File | Result | Failed first |
|---|---|---|
| loop-shell | 182 passed, 1 skipped | 16 |
| background-shell | 13 passed | 1 |
| inbox-rows (app) | 8 passed | 2 |
| finder | 67 passed | 1 |
| loop-approvals | 84 passed, 1 skipped | 3 |
| prompt-size | 3 passed | 1 |
| secrets | 33 passed, 1 skipped | 1 |
| cron-api | 14 passed | 3 |
| cron-deliver | 13 passed | 1 |
| cron-tool | 13 passed | 1 |
| discord-bridge | 28 passed | 1 |
| discord-outbound | 29 passed | 1 |

Browser, after `npm run build`, **not seen failing first**: background-chip (6 passed), schedule-runs (1 passed, now also checks the broken-file line on the page).

Also passing: cron-jobs, cron-server, cron-wire, scheduler-roles, secrets-children, secrets-reject, secrets-round2, secrets-round3, skills-hermes, loop-system, loop-memory, loop-w29-tools, session-mcp, discord-server, park-api, schedule-page, run-strip, no-kind-branch.

Both typechecks and eslint on the changed files are clean.

## One failure

`secrets-cli-env.test.ts` fails here: `/api/pick-folder` answers 501 instead of 200, and removing the temp home then throws EPERM, which hides the first error. I did not run it without my changes, so I cannot say it failed before. I changed neither `cli.ts` nor the folder picker. Check it on main before the merge.

## Done differently

- `loop-system.test.ts` (not in the plan) expected a backend tool's name in the system prompt. It came from the dropped list, so the assertion is now the opposite.
- The chat row also uses the failed colour for a row with `failed` and no exit code.

## no-kind-branch.allow.json

No lines needed: the test passes as it is.
