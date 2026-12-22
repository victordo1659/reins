# W53 T4: Inbox and Running

Built in the `w53/T4` worktree. Nothing is committed.

## For the lead

1. **Kind guard is red until the list changes** (`packages/core/test/no-kind-branch.allow.json`, not edited by me).

   Remove these (stale), all for `packages/app/src/runningRows.ts`:
   - `now`: `"return { now: rows.sort(newest), finished: finished.sort(newest) };"`
   - `now`: `"export function runningRows(b: RunningBody): { now: Row[]; finished: Row[] } {"`
   - `playbook`: `"export type Kind = 'chat' | 'playbook' | 'scheduled' | 'parallel' | 'queued' | 'background' | 'finished' | 'hold';"`
   - `stop`: `"background: ['log', 'open', 'stop'], finished: ['log', 'open'], hold: ['takeBack', 'open'], queued: [],"`

   Add these:
   - `now`, `packages/app/src/inboxRows.ts`: `"export function inboxRows(background: RunningBody['background'], jobs: CronJob[] | undefined, now: number): Done[] {"`
   - `now`, `packages/app/src/runningRows.ts`: `"export function runningRows(b: RunningBody): { now: Row[] } {"`
   - `now`, `packages/app/src/runningRows.ts`: `"return { now: rows.sort(newest) };"`
   - `stop`, `packages/app/src/runningRows.ts`: `"background: ['log', 'open', 'stop'], hold: ['takeBack', 'open'], queued: [],"`
   - `playbook`, `packages/app/src/runningRows.ts`: `"export type Kind = 'chat' | 'playbook' | 'scheduled' | 'parallel' | 'queued' | 'background' | 'hold';"`
   - `run`, `packages/app/src/InboxPage.tsx`: `"{r.job && <button type=\"button\" onClick={() => { act(r.job!, 'run').then(() => { say('Started.', { calm: true }); read(); }, fail); }}>Run again</button>}"`
   - `run`, `packages/app/src/RunningPage.tsx`: `"<RunRow key={r.key} id={r.key} title={r.title} words={r.words} tone=\"run\" meta={r.detail ? [...r.meta, r.detail] : r.meta} log={log} onCloseLog={() => setLog(undefined)}"`
   - `run`, `packages/app/src/RunRow.tsx`: `"id: string; title: string; words: string; tone?: 'need' | 'bad' | 'run'; why?: string; meta: string[]; lead?: ReactNode; actions?: ReactNode;"`

2. **The sidebar count does not include the queue question.** The Inbox section "Needs you" counts it; the number in the sidebar counts waiting chats only, as before. It is set in `App.tsx`, which T4 may not edit.
3. **Screenshots not seen.** Reading `E:\bench\w53` was refused by permissions. I did not look at the Inbox or Running pages by eye either; only the browser tests drove them.

## What changed

- **Inbox:** "Needs you" (waiting chats with quick answers, then the queue question with Start now and Wait) and "Finished" (scheduled runs and ended background work, newest first). Failed rows say "failed" in red with the reason on the second line. "Run again", "Open log", a click on a row opens its chat, a dot on rows newer than the last visit (`reins:inbox-seen`). Read every 5 s while the window is visible. Empty words for both sections, with "New job".
- **Running:** on the shared page parts. Only "Now"; "Finished" moved to the Inbox.
- **New files:** `inboxRows.ts` (the pure list) and `RunRow.tsx` (the row both pages draw, and the shared poll `usePoll`).
- **Server:** `GET /api/running` background items carry `failed`: the item says so, or the exit is not 0 and nobody stopped it. From the review: "could not run" and "ran over N minutes" now set `failed` (`background.ts`), and it survives a restart (`recover.ts`).

## Tests

All pass. One file at a time.

| File | Count | Seen failing first |
|---|---|---|
| `inbox-rows.test` (new) | 6 | the file did not load (no `inboxRows`) |
| `running-rows.test` | 12 | 1 (ended items still listed) |
| `running.test` | 4 | 1 (`failed`) |
| `background-shell.test` | 12 | 1 (ran over sets `failed`) |
| `background-recover.test` | 6 | 1 (`failed` after a restart) |
| `inbox.browser` (new) | 2 | only the "Started." line; the rest was written before the page but not run against the old one |
| `running.browser` | 1 | not run against the old app |
| `running-route.test` | 1 | unchanged |
| `sidebar.browser` | 1 | unchanged |
| `plainWords.test` | 15 | unchanged |
| `tokens.test` | 54 | unchanged |
| `no-kind-branch.test` | fails | only the lines in "For the lead" 1 |

- One expected time in my new `inbox-rows.test` was wrong on the first run after the code (11:59 for 12:00); I fixed the test.
- "could not run" has no test of its own; it is the same one flag as "ran over".
- `tsc --noEmit` for the root and `packages/app`, and `eslint` on the changed files: pass.

## Done differently or not done

- **`list-menus-running.browser` was not made.** It does not exist (the old list test had no Running case), and `running.browser` already uses the row menus.
- **"Started."** shows after "Run again": a run that still goes is not in "Finished", so nothing else would change.
- **No second park card** in the Inbox (lead's fix). `App` still passes `parked={null}`.
- **A stopped or skipped scheduled run** says "stopped" or "skipped" with its reason; only `failed` is red.
- **Line ends:** new files and the two pages are LF, as T1b left them (`core.autocrlf` stores the same).
- The two `docs/plan/*-brief.md` files were already changed before this task; I did not touch them.
