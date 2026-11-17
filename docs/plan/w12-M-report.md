# W12 Task M report: money and server seams

Worktree `E:/coding/reins-wt-w12`. No git add, commit, stash, checkout, reset or branch was run. No build and no browser or real test was run.

## Docs I used

The brief names `2026-11-15-w12-ship-plan.md` and `...-ship-spec.md`. Those files do not exist. The files in the worktree are `docs/plan/2026-11-16-w12-cli-plan.md` and `docs/plan/2026-11-16-w12-cli-spec.md`, so I used those, plus `w12-plan-review.md` (findings 1 to 14) and `w12-evidence/AGENTS.md` and `CLAUDE.md`.

The spec read returned lines 1 to 438 of 526. I did not read the last 88 lines (the owner-decision and review sections at the end). Sections 1 to 8 were read in full.

## Files changed

`git status --short` limited to my files:
```
 M packages/app/src/RestoreSettings.tsx
 M packages/server/src/approve-fence.ts
 M packages/server/src/server.ts
 M packages/server/src/session.ts
 M packages/server/src/settings.ts
 M packages/server/test/restore-routes.test.ts
?? packages/server/test/chat-cap-loop.test.ts
?? packages/server/test/chat-cap.browser.test.ts
?? packages/server/test/chat-cap.test.ts
?? packages/server/test/server-seams.test.ts
```
`git diff --stat` on the tracked ones:
```
 packages/app/src/RestoreSettings.tsx        | 11 ++++
 packages/server/src/approve-fence.ts        |  2 +
 packages/server/src/server.ts               | 44 ++++++++++---
 packages/server/src/session.ts              | 99 +++++++++++++++++++++++------
 packages/server/src/settings.ts             |  2 +
 packages/server/test/restore-routes.test.ts |  2 +-
 6 files changed, 132 insertions(+), 28 deletions(-)
```
New files: `chat-cap.test.ts` (166 lines), `chat-cap-loop.test.ts` (65), `server-seams.test.ts` (202), `chat-cap.browser.test.ts` (98).

`packages/app/test/safety.test.ts` was not touched (it stayed green).

Line endings: every existing file I edited is CRLF and still has 0 bare-LF lines. The four new test files were converted to CRLF (the other tests in the repo are CRLF). No U+2014 or U+2013 in any of them (checked by regex).

## What was built

- `settings.ts`: `chatCapUsd` (default 2, a finite number of 0 or more; 0 is no limit).
- `session.ts`:
  - `ownUsd`, `ownFence`, `fenceOn()`, `chatCap()`, `chatHeld()`, `chatLeft()`, `chatRoom()`.
  - The new `usdRoom`: the run's room and the chat room, the less of the two.
  - `capCheck`, now asking the `usd` question (`askCap`).
  - `settings()` takes `capUsd` and `approve`.
  - A new `open()` export.
  - `deps.priced`.
  - `autoAnswer`: the chat's own fence does not answer `trust`.
  - `toolIo` and `trustedCommands` read `fenceOn()`.
  - `DENY_CHAT` is used when the fence is the chat's own.
- `approve-fence.ts`: `DENY_CHAT` only.
- `server.ts`:
  - The settings action takes `capUsd` and `approve` (the words of spec 2.4 and 3.1).
  - `Body` got `capUsd` and `approve` on line 115, as finding 8 says.
  - `RESTORE_KEYS` and the GET body have `chatCapUsd`.
  - `deps.priced`.
  - `export interface Active` and `Server.active()`.
  - A stream counter and `GET /api/stream?only=` (replay and live).
  - The chat view has `open`.
  - The spec preview returns `check`.
- `RestoreSettings.tsx`: `Stop each chat at $` plus its hint, inside `more`, as its own `<label className="ffield">` with `type="number" step="0.01" min="0"`. It is not in `NUMBERS` (finding 6).
- `restore-routes.test.ts`: line 179 only (`chatCapUsd: 2`).

## Commands and results

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0, no output (run at the end, after the last edit) |
| `npm run lint` | exit 0, no output |
| `vitest run chat-cap chat-cap-loop server-seams restore-routes app/safety session.test.ts` plus the five guard files, final run | all pass except the two `no-kind-branch` projects (core and core-copy), see below. `chat-cap.test.ts` 12 passed, `chat-cap-loop.test.ts` 6 passed, `server-seams.test.ts` 10 passed. Totals: 2 failed, 255 passed |
| `no-style-literal`, `no-memory-name`, `no-provider-name`, `no-emdash` | pass |
| `no-kind-branch` | fails only on allow-list lines (non-hard). `"hard": []` and `"noReason": []`. The failing lines include task S's `cli.ts` and `cli/` lines, which are not mine. |

Regression net (the plan's second line plus the extra patterns of finding 9, in one run): `restore`, `parallel`, `session`, `server.test.ts`, `approve-fence`, `loop`, `app/safety`, `drive`, `p29`, `stream`, `m3-task`, `chat-cap`, `server-seams`.

- Result: 95 files passed, 1 failed (2384 tests passed, 1 failed, 7 skipped).
- The one failure is `p29a2-nonce.test.ts` "item 7: one Redactor per process > doctor and serve are given the shared instance". It reads the source text of `cli.ts` for `doctor(out, mods, {...}, redactor)`. Task S has moved that code, so it is S's to fix. It is not caused by M.
- This run was made with the ordering bug below fixed (see Deviations 3), so `session.test.ts` was green in it.

### Tests I saw fail first

- `chat-cap.test.ts`, run before any code: `Tests  9 failed | 3 passed (12)`, for example `AssertionError: the condition was not met in time: expected false to be true` at `Object.question` (no `usd` question ever opened). The 3 that passed were the "no question" cases. This is the same red as break-it (a) below.
- `server-seams.test.ts`: NOT seen red first. I wrote the code for steps 3 and 4 before those test files (see Deviations 2). Their red was proved by the break-its below instead.
- `chat-cap-loop.test.ts`: NOT seen red first, same reason. Break-it (e) proves it.

### Break-its

Each one: mutate, run the named test file, restore from a copy, check the hash against the copy.

| | Mutation | Failing test(s) |
|---|---|---|
| a | `capCheck` never asks | `chat-cap.test.ts`: 9 failed, including "turn 1 runs; message 2 asks with the spent and limit words and makes no second engine call" |
| b | `usdRoom` uses `run?.usdRoom()` only | `chat-cap-loop.test.ts` "a priced model: one reply with several tool calls stops between calls once the room is gone" (both wires) |
| c | `chatHeld` reads `run.usdRoom() === undefined` | `chat-cap.test.ts` "a block usd slice does not free a run that has no run budget: still held at $0.01" (only this one) |
| d | log `cap + N` | `chat-cap.test.ts` "overshoot: $0.40 spent over a $0.30 limit..." and "allow $5 more..." |
| e | `chatRoom` returns `chatLeft()` with no priced or unknown clause | `chat-cap-loop.test.ts`: "an unpriced model under the default $2 answers" and "a chat with a reply of unknown spend under the default still sends the next one", on both wires (4 failures). My first version of the unknown case did NOT fail under this mutation (the fake always sends usage, so the loop's total stayed known); I rewrote it with a cut stream (see Deviations 5) and re-ran: it fails now. |
| f | `autoAnswer` answers `usd` when auto-approve is on | `chat-cap.test.ts` "auto-approve never answers the usd question" (only this one). A first, blunter mutation (answer every `usd` question) failed 9; the narrower one is the one that counts. |
| g | `watchers: subs.size` | `server-seams.test.ts` "active() > is { busy: [], watchers: 0 } at rest; a stream makes watchers 1..." |
| h | live rows not filtered by `only` | `server-seams.test.ts` "GET /api/stream?only= > replays and streams only the named chats rows" |
| i | `fenceOn()` reads the newest settings row's `approve` (finding 11 version) | `server-seams.test.ts` "the fence is gone after the job: the next message asks" (the HTTP 400 case also failed, because it reads the logged settings rows) |

After every one, the file was restored from the copy and the SHA-256 matched the copy: `session.ts` `E9A7CE3C...97E4` and `server.ts` `2D9D6089...9357` (the hashes at the time the copies were made, before the last two small cleanups below). After the last cleanups (the `priced` parameter name, the `ans` rewrite and the `PROTECTED` space) I did not run the break-its again; typecheck, lint and all of the above unit tests were re-run after them.

## Browser test the orchestrator must run

- New `packages/server/test/chat-cap.browser.test.ts`. Written and typechecked, NOT run.
  - It starts a server with the test engine (two replies of $0.40) and `chatCapUsd` 0.3. It sends two messages through the API.
  - It checks that `section.qcard.usd` shows the spent and limit words and that the engine was asked once.
  - It types `1` in `Allow: more USD` and presses Allow. The second turn then runs, and "answered: allow 1" shows.
  - It opens Settings > Safety. The spinbutton is NOT visible before More is unfolded, as `settings.browser.test.ts:201` expects. It unfolds `smore`, finds `Stop each chat at $` holding `0.3`, and sees the hint.
  - It types `0.75` and blurs. The API then reads `chatCapUsd` 0.75. After a reload and unfolding More the field holds `0.75`.
- `settings.browser.test.ts` must still pass: it asserts that no spinbutton is visible before More is unfolded, and the new field is inside `more`. I did not run it.

## Allow-list lines (`no-kind-branch`, orchestrator edits the list)

My non-hard hits, exact lines:

New (add):
- `approve in packages/server/src/server.ts`: `  state?: unknown; workflow?: unknown; file?: unknown; spec?: unknown; files?: unknown; dir?: unknown; sameAsLast?: unknown; capUsd?: unknown; approve?: unknown;`
- `approve in packages/server/src/session.ts` and `model in packages/server/src/session.ts` (the same line): `  function settings(p: { autoApprove?: boolean; title?: string; model?: string; provider?: string; estimate?: number | undefined; label?: string; source?: 'table' | 'catalog'; effort?: string; effortLabel?: string; capUsd?: number; approve?: 'fence' }): Ack {`

Stale (remove): `model in packages/server/src/session.ts`: the same `function settings(p: { ... effortLabel?: string }): Ack {` line WITHOUT `capUsd?: number; approve?: 'fence'`.

Not in the scan's list now (I removed them): `'stop'` in `askCap`'s answer branch (I rewrote it to `ans === undefined`), and `model` in `deps.priced` (I named the parameter `name`).

Not mine (S's lines, in the same failing output): `stop`, `run` and `model` lines in `cli.ts`, `cli/serve.ts`, `cli/run.ts`, `cli-command.ts`.

## Deviations and things to know

1. Doc names (see above): the brief names ship plan and spec files that do not exist; I used the `cli` ones.
2. Order: for steps 3 and 4 (`chat-cap-loop`, `server-seams`) the code was already written when the tests were. Their red was shown through the break-its, not first runs.
3. `capCheck` is not a plain `async` function, which the spec says. It returns `Promise<void> | undefined`: `undefined` when no question is needed, so the caller does not await it. In `turnWithAutoCompress` it is written `const held = capCheck(); if (held) await held;`. The other three sites use `await capCheck()`. Reason: with `await capCheck()` there, the existing `session.test.ts` "a Stop while the engine is opening (after a switch) sends nothing" failed (`['one','hi']`), because the extra tick let a Stop land before `opening` was set. With this form that test passes unchanged.
4. `chat-cap.test.ts` uses `openSession` with `testEngine` (scripted cost per turn) instead of fake claude and `startServer`. It goes through the same `capCheck`, and it is faster and exact on dollars. `server-seams.test.ts` uses both: `startServer` over HTTP for the routes, and a session plus the test engine for the fence (a folder-trust question needs a `.mcp.json` in the folder, which the test writes).
5. Unknown-spend loop case: the fake provider always sends usage, so the spend can only become unknown through a cut stream (`dropAfter`). In that case the loop also refuses the retry inside the same reply when a limit is on. So the case runs the first message with `chatCapUsd` 0 and turns the $2 default on before the second message.
6. `deps.priced(provider, name)` resolves a missing model to the provider's default model (`defaultModel`) in `server.ts`. The spec writes `(p, m)`.
7. An early Edit of mine removed a space in `approve-fence.ts` (`const PROTECTED = new Set(...)`), which broke `no-provider-name`. I found it from the gate and fixed it. `git diff` of that file is now exactly the 2 added lines.
8. The brief forbids the whole suite. I ran the larger regression net above (about 100 server and app files, 10 minutes) because the plan's finding 9 asks for it. That is a bounded set, not `npm test`.

## Could not check

- The browser test and `settings.browser.test.ts` (not run, by the brief).
- The real Claude CLI engine: only the test engine and the loop with a fake provider were used.
- App unit tests other than `safety.test.ts`. The app typecheck passes with the new `open` field in the view JSON; the app state picks fields one by one, as the review says.
- `p29a2-nonce.test.ts` (fails on S's move of `cli.ts`).
- The break-its were not re-run after the last cleanups (point 7 and the `priced`/`ans` rewrites); the unit tests were.
