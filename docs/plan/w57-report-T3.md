# W57 T3 report: say "needs you" less inside the chat

## For the lead, first

1. **The guard fails until you change two lines** in `packages/core/test/no-kind-branch.allow.json` (not edited). Everything else in the guard passes.

   `packages/app/src/runningHere.ts`, word `playbook`. Old:
   ```
   out.push({ key: `play:${run.runId}`, id: run.runId, source: 'playbook', name: run.workflow ?? 'Playbook', state: run.phase === 'waiting' ? 'needs you' : 'running', ...(run.startedAt !== undefined ? { since: run.startedAt } : {}) });
   ```
   New:
   ```
   out.push({ key: `play:${run.runId}`, id: run.runId, source: 'playbook', name: run.workflow ?? 'Playbook', state: run.phase === 'waiting' ? 'waiting' : 'running', ...(run.startedAt !== undefined ? { since: run.startedAt } : {}) });
   ```
   `packages/app/src/shell.ts`, word `model`. Old:
   ```
   export function statusItems(sess: Pick<Sess, 'status' | 'cost' | 'costUnknown'> | undefined, reconnecting: boolean, extra: { context?: { text: string; title?: string }; model?: string; totals?: { need: number; running: number; spentToday: number }; live?: { cost: number; noCost?: true } }): { left: StatusItem[]; right: StatusItem[] } {
   ```
   New:
   ```
   export function statusItems(sess: Pick<Sess, 'status' | 'cost' | 'costUnknown'> | undefined, reconnecting: boolean, extra: { context?: { text: string; title?: string }; model?: string; totals?: { need: number; running: number; spentToday: number }; live?: { cost: number; noCost?: true }; onScreen?: boolean }): { left: StatusItem[]; right: StatusItem[] } {
   ```
2. **Discard `docs/plan/w50-shots/after-*.png`** (5 files). Running `composer-look.browser.test.ts` rewrote them. I did not restore them.
3. **T5 has one line to add:** `<StatusBar onScreen={chatShown} ...>` in `App.tsx`. Until then the status bar still says "Waiting for you".
4. **The waiting horse is gone from the screen.** It was part of the "Waiting for your answer" line. `Horse` `state="wait"` and its css now have no user. Say if you want the horse back without words, or the pose deleted.

## What changed

- `FeedView.tsx`: no line over the question card. The working line hides while the chat's own turn waits for the person, and no longer picks the "waiting" phrases. The step head shows no state words while it asks (its `aria-label` keeps them). The playbook head drops its words while the live run waits. The hidden status says "Waiting for your answer" while any question is open.
- `runState.ts`: `runLineOf` also gives `title` while a question is open. New `waitsForPerson(sess)`.
- `RunLine.tsx`: on the Chat tab the step's title stands in place of the words (nothing when there is no step). The Playbook tab is unchanged.
- `runningHere.ts`: the strip chip says "waiting".
- `shell.ts`: `statusItems` takes `onScreen` (default false) and drops the status item only for a waiting chat on screen. `StatusBar.tsx` passes its new `onScreen` prop through (default false).
- `ChatTabs.tsx`: the tab in front has a plain dot and no "(waiting)". Other tabs are as before.
- The `.waitline` css rule is left for T2.

**Background helper rule:** a question counts as a background helper's when it has an `owner`, no run id, and no `reins_helpers` call is still open. A background helper that asks during a later foreground helpers call reads as the turn's own, so the line hides then (marked `ponytail:` in the code). Telling them apart for certain needs a mark from the server.

## Tests

Seen failing first:
- `runLine.test.ts`: 13 pass. 3 failed first (two on `title`, one on `waitsForPerson`).
- `shell.test.ts`: 12 pass. 1 new one failed first.
- `needs-you.browser.test.ts` (new): 2 pass. Both failed first, but only the playbook one failed for the right reason (the old words were listed). The plain turn one failed on how my test opened the chat, which I then fixed, so it was never seen failing on the feature.

Old expectations changed:
- `live.browser.test.ts` (1 pass): four Chat tab lines.
- `horse.browser.test.ts` (1 pass): a question now has no horse. The reduced motion check moved to the galloping horse.
- `composer-look.browser.test.ts` (1 pass): its command stopped on a question, where the working line now hides. The test turns Auto-approve on first.

Passing, unchanged:
- App: tracksView 24, subagentRows 4, sending 6, seams 11, run-strip 4, runState 48, points 23, playbookShell 8, paneReady 3, p29d-unknown 9, m3-task-2-view-events 31, live 10, feedThinking 5, feed-groups 16, feed 50, elapsed 3, chatEffort 15, plainWords 15, roles-settings.browser 6.
- Server browser: vibe 7, split 2, split-f1 3, split-menu 1, send-indicator 1, scroll 2, chat-look 1, background-chip 6, tabs 1.

Both typechecks and eslint on the changed files pass. The guard: 14 of 15 pass, the failure is item 1.

## Done differently or not done

- `elapsed.test.ts:48` is **not** changed. With the `onScreen` input off by default the status bar words are the same there, and the test passes.
- The new browser test leaves the status bar out of its word search (item 3).
- `StatusBar.tsx` was not in the task's file list.
- The new test file and this report have LF line ends (`core.autocrlf` is true, so git stores them the same). Edited files are still CRLF.
