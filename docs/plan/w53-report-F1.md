# W53 F1 report

All the asked items are done. Both typechecks and eslint on the changed files are clean. No commit.
One thing is left for the lead: `no-kind-branch.test.ts` fails until the allow list is updated (lines at the end).

## Changes per item

Section 1:

1. `chips.css` uses `section.strip ul` and `li`. `app.css` uses `.side.strip > .ibtn, .side.strip > nav .ibtn` and `.side.strip > nav .badge`.
2. `playbook.css`: the 220 px row and 564 px height only when the canvas has a `.bpanel`.
3. `chat.css`: `.msg > .acts`.
4. `App.tsx`: `asking={pathBox || renaming !== null}`.
5. Memory's search words have `learning lessons corrections`.
6. `newEntry` compares `set`; the cleanup and `withoutSet` are gone.
7. `Chat.tsx`: a rise in scroll position counts only after a wheel, key, touch or scrollbar move down.
8. Opening a fold leaves live. If the opened fold still ends at the bottom, the log stays live.
9. `JobPrompt` tells App that a queue question is open, and the badge counts it.
10. `runningHere.ts`: `endOf` gives the word and the mark (tick, cross or a square): done, failed, stopped, paused, interrupted, ended. A background command you stopped now says "stopped". A helper with no answer takes the run's end word.
11. An open log stays after its job ends.
12. A parallel chip opens Agents on that run (`OPEN_RUN` event).
13. "Stop all?" disarms after 4 s.
14. The path box is cleared after a Start that worked.
15. `.titlebar > button.rlbtn:has(.rltx)` hides only Run under 440 px.

Section 2: the chip's `title` has the job's name and its last output line.

Section 3: Settings > Memory is one card. `ParallelGroup`, `StepChips` and `NodeWindow` use `brief`.

Section 4: a Settings section focuses Back. The slide-out panel takes the focus and gives it back to its button. `.rail .hint` uses `--t2`. An open Memory note is `d=` in the address.

Section 5: `RunStrip` gets App's parallel list, uses `usePoll` (stops when hidden) and memoises its items. `Chat` uses `runOf`. It asks for the job lines only while a background job runs.

Section 6: two-panes uses "Split right" and checks for two panes. look-shots checks for a blank row under the canvas. `sidebar.browser` checks that two chats stack. `background-chip` checks tick, cross and "stopped". `clicks.browser` has a new job, "add a mod from its page", with a check that the button can be seen. With item 3 undone it failed (opacity 0). Playwright clicks an invisible button, so without that check the test could not fail.

Section 7: the `parked` prop, `.sidehead > .anchor`, the `.ag .acts` opacity, `withoutSet`, the two folder-name copies and the false comment are gone. `count` and `plural` are now one `plural` in `feedGroups.ts`. The error-to-words helper is left.

## growth-chat

Cause: the "Sending" bubble was removed by an effect, which runs after the paint. For one frame the message was on screen twice, and under load Playwright saw both (strict mode). `Chat.tsx` now also works out the waiting list during the draw. The test now counts the copies with a MutationObserver: it got 2 every time before the fix and 1 after.

## Tests changed for new behaviour

- `stick.browser`, tool row case: opening the fold now leaves live, so the test scrolls back to the end first.
- `settings.browser`: Back now walks through Settings.
- `parallel-rail` and `stepChips`: short money form.
- `learned` and `w5Settings`: `MemoryPage` has two new props.
- `live.browser`: failed now and then, and also 6 of 6 times with a temporary log against the old app. Playwright's `click()` scrolled the row into view (119 px up), which rightly leaves live. It now uses `dispatchEvent('click')`. It passed 5 of 5 after.

## Test counts (last runs, all passing)

- App unit tests: 1874 tests in 150 files. The one run of all of them had 1872 passing and 2 old `stepChips` expectations failing; that file then passed 5 of 5.
- Browser, one file at a time: final-fixes 6 (new), sidebar 1, stick 9, background-chip 6, inbox 3, settings 1, clicks 1, mods-page 4, memory-settings 1, memory-page 1, growth-chat 1, live 1, chat-search 1, chat-look 1, chat-cap 1, smoke 3, front-door 4, agents 1, running 1, schedule-runs 1, split 2, split-menu 1, canvas 2, files 1, folder-box 1, command-bar 1, grips 1, composer-look 1, parallel-plain 1, plain-words 1, w53-sweep 1, vibe 7, media 1, link 3, goal-chip 1, look-shots 1.
- Some of these ran before the last `Chat.tsx` change (the growth-chat fix). The full browser suite was not run.

## Seen failing first

- Unit: `parallel-rail`, `settingsRegistry`, `viewHash`, `run-strip` (2).
- Browser, against the old app: final-fixes (all 6), stick (items 7 and 8), sidebar (item 1, panel focus), inbox (item 9), settings (item 6), clicks and mods-page (item 3), look-shots (item 2), background-chip (chip title).
- Browser, with one line undone: sidebar (item 4), background-chip (item 11), growth-chat.

Not seen failing: the panel giving focus back; the "stopped" mark and the tick and cross in the browser (the unit test for the words did fail first); the two-panes check.

## Done differently or worth knowing

- A reload keeps a Memory note only if it is in the first folder of the list. The folder picked on that page is not in the address.
- A search hit inside a closed "reads and searches" row may not be shown. The removed comment said it would be. Not checked, not changed.
- A background command in PowerShell reports exit 0 when the program exits 1, unless it ends with `exit $LASTEXITCODE` (documented in `loop/shell.ts`). Such a job gets a tick. The test adds that ending.
- `tokens.css`, page widths and font sizes are not touched.
- `npm run build` runs `reins doctor --no-probe` as one of its own steps.

## For the lead: `packages/core/test/no-kind-branch.allow.json`

Add:

```
done in packages/app/src/runningHere.ts: const DONE: Ended = { word: 'done', mark: 'ok' };
done in packages/app/src/runningHere.ts: const end = (word: string): Ended => (word === 'done' ? DONE : { word, mark: word === 'failed' || word === 'interrupted' ? 'bad' : 'idle' });
done in packages/app/src/runningHere.ts: const runEnd = (run: RunView): Ended => end(run.phase === 'done' || run.phase === 'failed' || run.phase === 'stopped' || run.phase === 'paused' ? run.phase : 'ended');
done in packages/app/src/runningHere.ts: return end(phase === 'done' || phase === 'failed' || phase === 'interrupted' ? phase : 'ended');
playbook in packages/app/src/runningHere.ts: if (item.source === 'playbook') return runEnd(run);
run in packages/app/src/runningHere.ts: const runEnd = (run: RunView): Ended => end(run.phase === 'done' || run.phase === 'failed' || run.phase === 'stopped' || run.phase === 'paused' ? run.phase : 'ended');
run in packages/app/src/runningHere.ts: export function endOf(sess: Sess, run: RunView, runs: ParallelView[], item: RunningItem): Ended {
run in packages/app/src/RunStrip.tsx: export function RunStrip({ sess, run, runs, onPlaybook }: { sess: Sess; run: RunView; runs: ParallelView[]; onPlaybook: () => void }) {
```

Remove (stale):

```
done in packages/app/src/RunStrip.tsx: <span className="strip-state">{over === undefined ? i.state : over ? 'failed' : 'done'}</span>
playbook in packages/app/src/runningHere.ts: if (item.source === 'playbook') return BAD.has(run.phase);
run in packages/app/src/runningHere.ts: export function endedBadly(sess: Sess, run: RunView, runs: ParallelView[], item: RunningItem): boolean {
run in packages/app/src/RunStrip.tsx: export function RunStrip({ sess, run, onPlaybook }: { sess: Sess; run: RunView; onPlaybook: () => void }) {
```
