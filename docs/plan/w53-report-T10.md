# W53 T10: scroll, text box, "Running in this chat"

Built in the `w53/T10` worktree. Nothing is committed.

## For the lead

1. **Kind guard is red until the list changes** (`packages/core/test/no-kind-branch.allow.json`, not edited). No stale entries and no hard hits. Lines to add, by word:

`done`, `packages/app/src/RunStrip.tsx`:
```
<span className="strip-state">{over === undefined ? i.state : over ? 'failed' : 'done'}</span>
```
`now`, `packages/app/src/runningHere.ts`:
```
if (held) out.push({ key: 'computer', id: 'computer', source: 'computer', name: 'Reins is using the computer', state: 'now' });
```
`playbook`, `packages/app/src/runningHere.ts`:
```
export interface RunningItem { key: string; id: string; source: 'playbook' | 'helper' | 'parallel' | 'background' | 'computer'; name: string; state: string; since?: number }
out.push({ key: `play:${run.runId}`, id: run.runId, source: 'playbook', name: run.workflow ?? 'Playbook', state: run.phase === 'waiting' ? 'needs you' : 'running', ...(run.startedAt !== undefined ? { since: run.startedAt } : {}) });
if (item.source === 'playbook') return BAD.has(run.phase);
```
`playbook`, `packages/app/src/RunStrip.tsx`:
```
playbook: onPlaybook, helper: onPlaybook,
playbook: showStop(run, sess) ? () => { void stopSession(sess, say); } : undefined,
```
`run`, `packages/app/src/runningHere.ts`:
```
export function runningHere(sess: Sess, run: RunView, runs: ParallelView[], held: boolean): RunningItem[] {
export function endedBadly(sess: Sess, run: RunView, runs: ParallelView[], item: RunningItem): boolean {
```
`run`, `packages/app/src/RunStrip.tsx`:
```
export function RunStrip({ sess, run, onPlaybook }: { sess: Sess; run: RunView; onPlaybook: () => void }) {
```
`phase`, `packages/app/src/runningHere.ts`:
```
const GOING: Partial<Record<NonNullable<ParallelView['phase']>, string>> = { setup: 'setting up', running: 'running', merging: 'merging', gating: 'checking' };
```

2. **Dead CSS left in `app.css`** (not mine to edit): `.bgbtn`, `.pop.bgpop`, `.bgitem`, `.bgname`, `.bgline` (about lines 132 to 139). For T12.
3. **`live.browser` failed once in 5 runs**: `expected 635 to be 633`, which fits the check of the zoom bar's place on the Playbook view (line 427). The other 4 runs passed. I did not find a link to this task, and did not prove there is none.

## What changed

### S1: the bottom is reached by hand (`Chat.tsx`)
- **Cause:** the log decided "was at the bottom" from the old height. When a block above took its real size (`content-visibility` guesses 120 px) in the same frame as something below grew, the browser's scroll anchoring moved the log up, the old-height test failed, and the log stayed short of the end with no "Jump to live".
- **Fix:** one "live" flag that only the person clears (a scroll up, a search hit, "Show in Chat", "Go to the question"). While live, the size observer goes to the end and scroll anchoring is off. A scroll down also gets back to live at the end as it was at the last scroll event.
- A scroll up of less than 40 px now leaves live. Before, the next row pulled the log back.
- `content-visibility` stays.

### S4: compact text box
- One line at rest, grows to 40% of the window (`field-sizing`; without it, 48 px when there is text). An empty box is one line, and long placeholder words are cut with an ellipsis.
- From 520 px of composer width everything under the text is one row. The separate context line is gone (rule removed from `restore.css`).
- Idle composer height: 104 to 82 px at a 1100 px window, 140 to 118 px at 520 px.

### S8: "Running in this chat"
- `BgChip.tsx` is deleted. `RunStrip.tsx` draws one line above the text box, `runningHere.ts` is its list. Styles are in `chips.css`.
- It lists the playbook run, playbook helpers at work, parallel runs this chat started, background jobs and background helpers, and the computer hold.
- Chip: name, time, state. A job opens its log; a playbook or helper opens the Playbook; a parallel run opens Agents. Stop for jobs, playbook, computer, and parallel ("Stop all?" asks once more).
- A finished one stays 5 s with a tick or a cross. "+N more" shows the rest.
- `parallel.ts`: two fields the server already sends are now typed (`ended`, `job.owner`).

**No data for:**
- Helpers of a plain chat turn (not background): they only write notes, so they have no chip.
- Scheduled runs this chat made: a job does not name its chat.
- One chip per parallel task: there is one per run.
- Live time for a helper: none is shown.

## Tests

### Written first and seen failing

| File | Failed first | Now |
|---|---|---|
| `stick.browser` (new) | 4 of 7 | 7 pass |
| `run-strip.test` (new) | the file did not load | 3 pass |
| `background-chip.browser` | 1 | 4 pass |

In `stick.browser` these failed first: something above shrinks while something below grows (324 px short), one small scroll up, and the text box at 1100 and 520 px.

These passed on the old code too, so they only guard: a tool row opened with the CPU slowed, the wheel from the top, and the wheel while text grows.

**The lead's clue:** I did not reproduce the failure of `live.browser` line 267 by slowing the CPU (1x, 4x, 8x, 20x, three rounds each, and 3 rounds at 6x). The test that does fail makes the same two height changes in one frame by hand. The slow-CPU test is kept as well.

### Also run (all pass)
points 23, tokens 54, plainWords 15, voice-input 8, composer-look 1, chat-draft 2, unsent 1, goal-chip 1, files 1, tabs 1, split 2, split-small 1, models-words 1, chat-look 1, scroll 2, chat-search 1, chat-actions 7, send-indicator 1, vibe 7, horse 1, growth-chat 1, first-day-app 5, live 1 (see "For the lead" 3).

### Checks
- `tsc --noEmit` for the root and `packages/app`: pass. `eslint` on changed files: pass.
- `no-kind-branch.test`: fails only on the lines above.

## Done differently
- The strip reads `/api/parallel` and the holds itself every 3 s, so `App.tsx` did not need an edit.
- `packages/server/test/fake-provider.ts` got `clear()`, so a test can drop replies it did not use.
- `restore.css` is not in the task's file list; one rule removed.
- `composer-look` wrote screenshots under a throwaway prefix, which I removed.
- I did not look at the strip by eye in a screenshot; its behavior is tested, its looks are not.
