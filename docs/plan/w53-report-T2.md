# W53 T2: Schedule

Built in the `w53/T2` worktree. Nothing is committed.

## For the lead

1. **Merge T4 before T2.** `RunningPage.tsx` in this branch still uses `.schp-job`, `.schp-main`, `.schp-btns` and `.schp-jobs`, and their CSS is deleted here. Until T4 is in, "Running now" has no row styling. `running.browser` passes (1 of 1).
2. **Kind guard is red until the list changes** (`packages/core/test/no-kind-branch.allow.json`, not edited). All under the word `run`.
   - Remove under `packages/app/src/SchedulePage.tsx`:
     - `"<button type=\"button\" onClick={() => onAct('run')}>Run now</button>",`
     - `"<Dropdown label=\"If missed while Reins is off\" value={j.catchUp === false ? 'skip' : 'run'} onChange={(v) => onPick(v === 'run')} options={[{ value: 'run', label: 'Run once now' }, { value: 'skip', label: 'Skip' }]} />",`
     - `"function JobRow({ j, started, onOpen, onAct, onEdit, onRemove, onMenu, onMissed }: { j: CronJob; started?: string; onMissed: (catchUp: boolean) => void; onMenu: (e: MouseEvent<HTMLElement>) => void; onOpen: (id: string) => void; onAct: (what: 'run' | 'pause' | 'resume') => void; onEdit: () => void; onRemove: () => void }) {",`
   - Add under `packages/app/src/SchedulePage.tsx`:
     - `"export const toneOf = (s: Run['status'] | undefined): 'need' | 'bad' | 'run' | undefined =>",`
     - `"s === 'failed' ? 'bad' : s === 'stopped' || s === 'needs-you' || s === 'missed' ? 'need' : s === 'running' ? 'run' : undefined;",`
     - `"return <Dropdown label=\"If missed while Reins is off\" value={j.catchUp === false ? 'skip' : 'run'} onChange={(v) => onPick(v === 'run')} options={[{ value: 'run', label: 'Run once now' }, { value: 'skip', label: 'Skip' }]} />;",`
     - `"actions={<button type=\"button\" onClick={() => doAct(j.id, 'run')}>Run now</button>}>",`
   - Add under `packages/app/src/ScheduleJob.tsx` (new file):
     - `"onBack: () => void; onAct: (what: 'run' | 'pause' | 'resume') => void; onEdit: () => void; onRemove: () => void;",`
     - `"<button type=\"button\" className=\"primary\" onClick={() => onAct('run')}>Run now</button>",`
3. **`settings.browser` fails (1 of 1):** its list of section names has 7 rows and the app shows 8, the extra one being "Usage". This task does not touch Settings.
4. **`look-shots.browser`** (not run, not edited) clicks "Edit" on the Schedule list (line 121). "Edit" is now on the job's page, so T12 needs to click the job's name first.

## What changed

- **List:** one row per job with name, "at 09:00 on weekdays, next ...", last state at the right, the reason under it, and "Run now". The right-click menu is as before. "New job" is the header's main button.
- **Detail** (`d=<job id>`, new `ScheduleJob.tsx`): Back, Run now, Pause or Resume, Edit, Remove (asks first), the instruction or playbook, the facts, and the run history.
- **Form:** New job and Edit show in place of the list. The approval line is under the Approvals field.
- **Keyboard:** an opened job starts on Back. Going back returns to the job's row, also after the browser's Back.
- **Cleanup:** `RunsFold`, `JobRow` and the old `.schp` list rules are gone. `CronJob`, `CronRun`, `CronList` and `act` keep their shape.
- Nothing changed on the server.

## Tests

| File | Before the change | Now |
|---|---|---|
| `app/test/schedule-page.test.ts` | failed to load (no `ScheduleJob`), so no single test ran | 26 pass |
| `server/test/schedule-runs.browser` | 1 failed | 1 pass |
| `server/test/list-menus-schedule.browser` | 1 failed | 1 pass |

Also run, all pass: `sidebar.browser` 1, `command-bar.browser` 1, `running.browser` 1, `plainWords` 15, `tokens` 54, `parts` 11.

Fail: `settings.browser` (see 3) and `no-kind-branch` (see 2).

Both typechecks and eslint on the changed TypeScript files pass.

## Done differently or not done

- The playbook on a job's page shows as its file path, not its name.
- The list row still says "asks" or "approves all" for a job with its own rule.
- The list row no longer has "Open the chat" for the last run; it is in the run history. After "Run now" the row still offers it.
- A run state reads "needs you", not "needs-you".
- A `d` that names no job shows "This job is not here any more." with a way back.
- The Hermes images were not opened: reading `E:\bench\w53` was refused. I looked at the list and the detail at 1100x760 (temporary screenshots, removed): nothing was cut off.
- Line ends: `ScheduleJob.tsx` and the rewritten `schedule-page.css` are LF. Git stores both as LF anyway (`core.autocrlf`).
