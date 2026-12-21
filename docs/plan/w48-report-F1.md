# W48 F1 report: fixes after the final review

All six blocking items and nine of the non-blocking ones are fixed. For every behaviour change I wrote the test first and watched it fail. Where the test came after the fix, I broke the fix again to make sure the test fails (noted per item). Nothing is committed.

## Blocking

**B1. A wake in a cut chat waits for its item.**
- **Change:** `flushWakes` and `flushCaps` in `server.ts` skip a chat while `park.cut(id)` is true. In `park.ts`, `act` and `dismissAll` call a new host hook `settled(id)`, which the server wires to `flushWakes` and `flushCaps`.
- **Test:** `park-api` "F1 B1: a wake in a cut chat waits past Unpark until that item is resumed or dismissed". It failed first: the wake went out on Unpark.

**B3. A parallel run cut again comes back as a new item.**
- **Change:** the parallel key now carries a round, `parallel:<id>:<round>`, where the round counts the items of that run already resumed or dismissed (`parallelRound` and `rekeyParallel` in `park/cuts.ts`). The same rekey runs in park and at boot, so recover's `round 0` keys line up.
- **Tests:** `park-api` "F1 B3" failed first (it merged into the old resumed item). `park-cuts` "parallel rounds" covers the rekey. The B7 test's key changed to `:0`.

**B4. A parallel Resume that resumes no task answers 409.**
- **Change:** the parallel resume in the park host returns a conflict when no task was resumed, and the item stays open.
- **Test:** `park-api` "F1 B4" failed first (200, and the item was marked resumed).

**B5. After a restart, a parallel Resume goes on in each task with no second click.**
- **Change:** `resumeParallel` takes the resume step as a parameter. The park host passes `resumeAnswered`, which resumes the run and then answers the park pause's resume question, the same way `resumeRun` already did for one run.
- **Test:** `park-api` "F1 B5" failed first (it timed out waiting for the task's next request).

**B2. SIGHUP parks too.**
- **Change:** a new `signalStop` in `cli/serve.ts` listens for SIGINT, SIGTERM and SIGHUP, each once.
- **Test:** `serve-signal` (4 tests). All four failed first (no export). With SIGHUP taken out of the list again, exactly the SIGHUP test fails.

**B6. The desktop parks in process on an OS event.**
- **Change, server:** `Io.onPark` (`cli-command.ts`) is passed through `serveCommand` to `runServe`. Once the server serves, it hands over a function that runs `host.park({ auto: true })`. The sync part (the notes, park.json, parked) is done before that call returns.
- **Change, desktop:** `main.mjs` keeps that hook (`parkHook`), and `session-end`, `suspend` and `shutdown` call `autoPark` in `tray.mjs`. `autoPark` uses the hook when there is one, and the HTTP request only when the window opened a server that was already running.
- **Tests:** `serve` "F1 B6: io.onPark gets the in-process park, and calling it writes park.json and parks before it returns" failed first (no hook). `desktop-tray` has two "F1 B6" tests on `autoPark`. With the hook ignored again, exactly the hook test fails.

## Non-blocking, fixed

**1. park-kill.**
- **Change:** a missing build now fails with words ("needs the build") instead of skipping. The test waits 5 s of quiet, then presses Resume and checks that the request holds INTERRUPTED.
- **Bug found:** that last check failed. A hard kill in a chat's first turn left no `engineSessionId`, so the reopened chat started a fresh conversation and the cut call was lost. `session.ts` now keeps the conversation id as soon as the engine saved a reply with a tool call in it (`keepConversation`, called on each live `tool_call` event). The test passes with that fix.

**2. Login item failure at start is printed.**
- **Change:** at start, a failed `applyLogin` writes `[reins] <note>` to stderr.
- **Test:** `park-api` "F1 NB2" failed first.

**3. A failed tray Park click is shown.**
- **Change:** `parkByHand` returns whether the server took the park, and `main.mjs` shows a notification when it did not.
- **Test:** `desktop-tray` "F1 NB3". It was written before the code and failed on the missing export.

**4. No work starts while parked.**
- **Change:** while parked, answering a run's resume question with "resume" in the chat answers 409 with the parked words, and so does `/api/parallel/<id>/resume`. After Unpark the answer goes through.
- **Test:** `park-api` "F1 NB4" failed first (200).

**5. A failed Resume leaves Reins parked.**
- **Change:** `act` restores parked when the resume fails.
- **Test:** `park-act` (fake host) failed first.

**6. Resume after a sudden stop runs without auto-approve.**
- **Change:** a Resume of a run or a parallel run with `how: 'sudden'` calls `autoOff` on its chat. For a parallel run that is every task chat, from the new host member `parallelChats`. `idle` gives auto-approve back.
- **Test:** `park-act`, two tests. Both failed first.

**7. Missed jobs can be dismissed.**
- **Change, server:** `dismissAll` moves the "since" time of the missed list, so they clear.
- **Change, app:** the card shows Dismiss all when there are two or more items, or any missed job.
- **Tests:** `park-act` "F1 NB7" and `resume-card` "F1 NB7". Both failed first.

**9. Ctrl-C says what is happening.**
- **Change:** on the first stop signal it prints "Parking. Press Ctrl-C again to stop now." The handler is taken once, so a second Ctrl-C stops the process at once.
- **Test:** `serve-signal`.

**11. The park's stop card no longer stops a whole parallel run.**
- **Change:** a new session method `parkStop(text)` is `card(text, 'stop')` without reaching the attached run. The park's `stopCard` uses it.
- **Test:** `park-api` "F1 NB11: parking the chat that started a parallel run pauses the run tasks, it does not stop the run". It checks that the task gets only the park's own card. It failed with `card()` put back.

**13. Deviation, noted.** A background Resume sends a resume turn instead of rerunning the command. It is safer and goes through approval.

## Non-blocking, not done
- **8 (sleep):** wake-up unpark needs a design choice: unpark on its own, or say so on the card. Left for the lead.
- **10 (seedLogin):** checked, and the risk is real. `GET /api/restore/settings` returns `readSetting`, which gives the default `false` for `start.atLogin`, so `atLogin` is never undefined. On a first desktop start (no marker file), the seed runs whether the owner saved `false` or saved nothing, and it can overwrite a saved `false` with the tray value. A fix needs the server to say whether the key was saved. Not cheap, so not done.
- **12 (`wave.kick` at start):** not in park's scope.

## Checks
- **Both typechecks:** clean (`tsc --noEmit -p .` and `-p packages/app`).
- **eslint:** clean on all 20 changed files.
- **Line endings:** CRLF files stay CRLF; the LF files are LF in the index too. No em dashes.

### Test runs on the final code, one file at a time

| File | Result |
|---|---|
| `park-api` | 20 passed |
| `park-act` | 6 passed |
| `park-close` | 1 passed |
| `park-cuts` | 9 passed |
| `park-address` | 9 passed |
| `park-kill` (after build) | 2 passed |
| `park.browser` (threads, after build) | 1 passed |
| `cli-park` | 2 passed |
| `serve` | 5 passed |
| `serve-signal` | 4 passed |
| `resume-card` | 14 passed |
| `desktop-tray` | 23 passed |
| `parallel-api` | 11 passed |
| `session-question` | 6 passed |
| `cron-server` | 34 passed |
| `recover` | 13 passed |
| `background-recover` | 5 passed |
| `palette` | 19 passed |
| `session` | 145 passed |
| `session-first-reply` | 7 passed |
| `session-parallel` | 8 passed |
| `session-tracks` | 11 passed |
| `loop-resume` | 67 passed, 1 skipped (the Windows POSIX-mode test, already in the file) |
| `loop-resume-fix` | 59 passed |
| `p29c-store` | 2 passed |
| `exit` | 10 passed |
| `store-sessions` | 10 passed |

**Desktop:** `npm run pack`, then `npm run smoke`: SMOKE OK.

### The kind-branch guard
`no-kind-branch` fails, 28 of 30 (one test, in both core projects). I left `allow.json` alone as told.

The hits are plain words on lines I changed, not lookups by kind. The guard wants these lines on the list:
- `session.ts`:
  - `function cardIn(text: string, kind: 'steer' | 'now' | 'stop', command: string | undefined, by: 'tool' | undefined, reach: boolean): Ack {` (two hits: now, stop)
  - `return cardIn(text, 'stop', undefined, undefined, false);`
  - `const attached = kind === 'stop' && reach ? attachedRun() : undefined;`
- `cli/serve.ts`:
  - `stop: io.stop ?? signalStop(process, c.err),`
  - `export function signalStop(proc: Pick<NodeJS.EventEmitter, 'once'>, say: (s: string) => void): Promise<void> {`
- `serve.ts`: `export async function hostServer(o: Omit<ServeOptions, 'stop' | 'open' | 'onPark'>): Promise<Hosted> {`
- `park.ts`: `run: (c) => guarded(c, [c.sessionId], () => host.resumeRun(c.sessionId, c.runId!)),`
- `server.ts`: `function resumeParallel(run: ReturnType<Store['listParallel']>[number], resume: (s: Session, rid: string) => Ack = (s, rid) => s.resume(rid)): Reply {`

These six lines on the list are stale now:
- `server.ts`:
  - `function resumeParallel(run: ReturnType<Store['listParallel']>[number]): Reply {`
  - `stopCard: (id) => { sessions.get(id)?.card(park.stopText, 'stop'); },`
- `park.ts`: `run: (c) => host.resumeRun(c.sessionId, c.runId!),`
- `serve.ts`: `export async function hostServer(o: Omit<ServeOptions, 'stop' | 'open'>): Promise<Hosted> {`
- `session.ts`: `const attached = kind === 'stop' ? attachedRun() : undefined;`
- `cli/serve.ts`: `stop: io.stop ?? new Promise<void>((resolve) => {`
