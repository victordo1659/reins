# W57 plan: what the app still misses

Branch `feat/w57-gaps`, from 1834a536. Plan only. `file:line` marks are for that commit, in `packages/app/src` unless a path says otherwise.

## 0. Read first

**Checked:** the code and tests named here were read. One thing was measured, in a headless Chromium 151 with a small test page: how CSS `zoom` on the page root changes sizes and positions (section 3). No Reins test, build or app was run. This worktree has no `node_modules`, so install before building.

**Found in the code that changes the work**

| # | Found | What it means |
|---|---|---|
| F1 | There is one engine: Reins' own loop (`packages/server/src/loop/engine.ts:120`). Claude Code and Codex are not engines here; the old `claude` mod is retired (`packages/server/src/mods/retired.ts:2`). `engine_session_id` names Reins' own file, `<home>/conversations/<id>.jsonl`. | Editing works the same with every provider. No "this engine cannot" case is needed. |
| F2 | That file is what the model is sent. It has no link to the chat log, and a compression starts it again from a summary (`loop/store.ts:465`). | An edit needs a link from the file to the log, and must be able to go back past a compression. |
| F3 | A plain chat turn takes a restore point only when it uses tools, and the `point` row is written at the END of the job (`packages/server/src/session.ts:1878-1908`). | The point of an edited message is the first `point` row after it, not one before it. |
| F4 | `TitleBar.tsx` does not say "needs you". The line under it (`RunLine.tsx`) and the browser tab's title do. | Item 1 changes the run line, not the title bar. |
| F5 | With an open question and no run, the run line holds the only Stop: `Chat.tsx:394` tells the box so. | The run line loses its words, not its buttons. |

---

## 1. Say "needs you" less

"On screen" means the chat the person is looking at. Every other chat and page keeps all its cues.

| Place | For | On screen: now |
|---|---|---|
| Question card in the feed | the question | **keep** |
| Row in the sidebar: dot, "Needs you", count when over 1 (`Rail.tsx:27-36`) | which chat | **keep** (one mark) |
| "Waiting for your answer" over the card (`FeedView.tsx:27`) | points at the card | drop |
| Working line under the card (`FeedView.tsx:67-84`) | says work goes on | hide while a question is open |
| Step head and playbook head: "waiting for you" (`FeedView.tsx:102`, `:122`) | state of the step | no visible words while it asks; the button's `aria-label` keeps them |
| Run line, "Waiting for you · gate question" (`RunLine.tsx:40-45`, words from `runState.ts:71`) | where the run is, Stop | Chat tab: the step's title in place of these words; "Go to the question" and Stop stay. Playbook tab: unchanged, the question is not visible there |
| Strip chip "needs you" (`runningHere.ts:18`) | state of a run | says "waiting" |
| Status bar, "Waiting for you" (`shell.ts:41`) | state of the chat | drop the item while waiting |
| Chat tab: amber dot and "(waiting)" (`ChatTabs.tsx:45-46`) | which chat | drop for the tab in front; other tabs keep it |
| Inbox badge (`App.tsx:700`, `Sidebar.tsx:85-90`) | something waits elsewhere | does not count chats on screen |

Not changed: Inbox page (`InboxPage.tsx:51`), Agents page (`AgentBoard.tsx`, `AgentPanel.tsx`, the totals at `shell.ts:37`), Running page (`runningRows.ts:42`), the badge on a playbook block (`LiveLogView.tsx:17`, `StepChips.tsx:20`: it says which block), browser tab title (`state.ts:190`), alerts (`notify.ts:26`, only while the window is not in front).

**Screen reader.** `FeedView.tsx:194` is a hidden `role="status"` that is always in the page. It says "Waiting for your answer" while a question is open. The working line's own hidden status goes with the line, so it is said once.

**Folded sidebar.** The row is not visible then. The question itself is, and the badge still counts chats on other screens.

---

## 2. Pinned chats

- New column `sessions.pinned_at`, added the way `archived_at` was (`packages/server/src/store.ts:327`). `setPinned(id, at | null)` sits beside `setArchived` and does not touch `updated_at`.
- Actions `pin` and `unpin` beside `unarchive` (`packages/server/src/server.ts:359`). The chat's view (`server.ts:985`) gets `pinned: <time>`.
- `railGroups` (`state.ts:195`) returns `pinned`: pinned and not archived, oldest pin first, so the list does not jump. These chats leave their folder group. The folder's head stays even when it is empty, or "New chat in this folder" would be lost. (`state.ts:205` reads `sessions[0]!`, so the sort must use the newest chat of the folder, pinned ones included.)
- Archive takes the chat out of the group because the group skips archived chats. The pin itself stays, so Undo and Unarchive bring it back pinned. Delete removes the row, pin included.
- Pin and Unpin come from `chatItems` (`ContextMenu.tsx:80`), so the sidebar, the tabs and the Agents list get them at once. An archived chat has no Pin. The command bar gets one line beside Archive (`commandBar.ts:43`).
- **Another open window:** a named stream event `chats`, sent like `park` (`server.ts:2297`), after pin, unpin, close, unarchive and delete. The app then reads `/api/state` with the reader that `CHAT_GONE` uses (`App.tsx:286-306`). It is not a log row, because a row would change the chat's "last used" time.

---

## 3. Settings > Appearance

One new section, "Appearance", first in the list, in a new group "Look". Two rows of three buttons. Both are saved in the browser like the theme is today (`theme.ts`).

**Theme: Dark, Light, Same as Windows.** `reins-theme` may now also hold `system`. That follows `matchMedia('(prefers-color-scheme: light)')` and changes live. The sun/moon button stays: it picks the opposite of what shows, as a fixed choice. No choice yet still means dark.

**Text size: Small 0.9, Normal 1, Big 1.15.** One rule on the root: `zoom: var(--zoom)`. It scales text, rows, icons, popups and the canvas together, and multiplies with the bigger step from 1500 px. New size tokens would not do it: the canvas has its own fixed sizes (`playbook.css`), and many rules use plain px.

**What breaks, measured:** at 1.15, `getBoundingClientRect` and `clientX` give window pixels, but `style.left` takes zoomed ones. A popup placed at its button's 115 px landed at 132 px. `100vh` became 920 px in an 800 px window. `height: 100%` stayed right. `innerWidth` did not change, and media queries read the window too.

**Fixes**
1. New `zoom.ts`: `rect(el)`, `at(event)` and `page()` give the same numbers divided by the zoom. Swap them in at: `ContextMenu.tsx:19,63-64`, `Dropdown.tsx:42-44`, `Pop.tsx:22-23`, `Grip.tsx:17`, `Panes.tsx:62-89`, `CanvasView.tsx:141,175,223,240,252,280-281,329-331,382-384,412-432,452`, `App.tsx:603`. At size 1 nothing changes. `Chat.tsx:333-334` and `CommandBox.tsx:33` only compare two points, so they stay.
2. Each `vh` and `vw` is divided by `var(--zoom)`: `chat.css:215,220`, `chips.css:8,23`, `composer.css:5`, `dropdown.css:9`, `KeysDialog.css:1`, `memory-drafts.css:19`, `menus.css:10,12,13,17`, `modstore.css:2`, `running.css:6`.
3. Stays as it is: the 880 px and 1500 px steps do not move with the size. Big in a window just over 880 px is tight. The lead looks at pictures of that.

---

## 4. Edit a message

### What the person sees

1. **Edit** on one of their messages. The text, files, skills and tags go in the box. What was in the box is kept aside, and comes back after Send or Cancel.
2. A small bar over the box: "Editing an earlier message. The messages after it fold away and the AI no longer sees them." with **Cancel**.
3. If files changed after that message, one more line: "3 files changed since then. They stay as they are." with a button **Put files back...**. It opens today's restore preview (`Chat.tsx:391`). Keeping the files needs no click. Putting them back is its own step, done before Send, so there is no half-done mix of the two.
4. **Send.** The old message and all after it fold into one line: "Earlier version · 6 messages · Show". The new message and its answer follow.

### How it works

**One row, one truth.** `POST /message` takes `replaces: <seq>`. The new `message` row carries `replaces`. That one row is the whole edit: written or not written, nothing between. No log row is changed or deleted.

**`liveRows(rows)`** (new, `packages/server/src/live-rows.ts`, pure, also used by the app): each row with `replaces: from` at seq `to` hides the rows `from <= seq < to`. `cutsOf(rows)` gives those ranges. Editing an edit adds a second range.

**The conversation file is never cut.** Two additions:
- Before it writes, `save()` (`loop/engine.ts:284`) adds `{"t":"mark","seq":N}` when N differs from the last mark this open engine wrote. N is the newest `message` row of the chat. All writes to the file go through `save()`, compression too.
- `load()` (`loop/store.ts:369`) gets the cuts. A line whose mark is inside a cut is counted for cost first, then skipped, **before** the summary check at `:465`. So a compression made after the edited message is skipped too, and the full text from before it comes back.

`OpenOptions` (`packages/core/src/fake-engine.ts:46`) gets `mark?: () => number | undefined` and `cuts?: Array<{ from: number; to: number }>`. `openEngine` (`session.ts:954`) fills both from the log on each open. A crash right after the edit is safe: the next open reads the same log and makes the same cuts.

**The live engine.** The edited turn, before anything else in its work: wait for an engine that is still opening (`opening`, it may have read the old cuts), then `dropEngine()`, `loaded.clear()`, `goalReset()`. The next open reads the file with the cuts. `memFresh` is true for this turn, because the memory text may have been in the hidden part.

**Refusals,** all checked in `Session.message()` before any row is written or any engine dropped:

| Case | Answer |
|---|---|
| a turn is running | 409 "Press Stop first, then edit." It must not become a steer card (`session.ts:2022`) |
| a run is left paused | 409, as Compress does (`session.ts:1982`) |
| not a message of the person, or hidden already (another window was first) | 409 "That message was replaced already." |
| message from before W57 | 409 "This message is too old to replace." |
| the new text is a `/command` that is not a message | 400 in the route, before the command runs (`server.ts:262`) |

All of today's refusals (parked, provider gone, bad tag, unknown skill) also come first. Only then is the later background work stopped, and then the row is written. After any refusal the text stays in the box, still in edit mode.

**Messages from before W57** have no mark in the file, so the cut cannot be exact. New `message` rows the person sent (`session.ts:1960` and `:2046`) carry `mark: true`. Without it, Edit does what it does today: the text goes in the box and is sent as a new message. Its tooltip says so. The same holds for commands and templates.

### Exactly what happens to the rest

| | |
|---|---|
| **Files changed after** | Kept, unless the person puts them back first. The point is the first visible `point` row after the message. If that row has no `before`: "Reins has no restore point for them." An expired point says so in the preview (`restore-flow.ts:33`). The preview lists every file, says how many later jobs it undoes, and a restore can be undone. |
| **What the AI knows of kept files** | Nothing is added to its prompt. A dropped engine forgets what it read (`loop/engine.ts:158-159`), so it must read a file again before it changes it. |
| **Running turn, helpers in it** | Edit is not shown while the chat works. Stop ends the turn and its helpers. |
| **Background work** started after the message | Stopped as closing the chat does (`session.ts:1077`), so no wake arrives about work the AI cannot see. The bar names it: "This also stops: npm run dev." |
| **Background work** started before it | Goes on, and its result arrives as always. If the result already came in a hidden message, the AI no longer has it. |
| **Parallel runs** | Go on, in their own folders. The strip still shows them. |
| **Cost and limits** | Unchanged: the money was spent. `spentOf` reads all rows, and the file still counts every line. |
| **Goal, model, settings** | Stay as they are now. |
| **Saved memory and skills** | Stay. They have their own Undo. |

**Who else would still read the old messages.** One `liveRows` line at the top of each: `contextSize`, `contextWindow`, `stillOverAfterCompaction` (`settings.ts:292,305,329`), the review's `transcript` (`review.ts:41`), `contextOf` for helpers (`agent-tools.ts:248`), `collect` (`learn-signals.ts:24`), Save as playbook (`drafts.ts:184`), Export (`chat-export.ts:12`); in the app `usageOf` (`usage.ts`) and `runView` (`runState.ts:192`). Search still finds old text, and a hit opens the fold. Reads of money, settings, points and paused runs keep all rows.

---

## 5. Tasks

Rules for all: mods stay mods, no kind lists, no new limits, the prompt does not grow, no new packages, CRLF, no em dashes. Browser tests run headless with a temp home. **Only T3 may edit `packages/core/test/no-kind-branch.allow.json`, and only to swap the one line it changes** (`runningHere.ts:18`). `Rail.tsx:27` is on that list, so T5 leaves the line as it is.

Done, for each: its tests failed first and pass now, the other tests of the files it touched pass, `npm run typecheck` and the guard pass.

### Wave 1

**T1. Edit, server.**
Files: core `fake-engine.ts`; server `loop/store.ts`, `loop/engine.ts`, `session.ts`, `server.ts` (the `message` action only), new `live-rows.ts`, `settings.ts`, `review.ts`, `agent-tools.ts`, `learn-signals.ts`, `drafts.ts`, `chat-export.ts`.
Tests first, in new `packages/server/test/message-edit.test.ts` (fake model server, reading the request it was sent):
1. Three turns, edit the second: the next request holds turn 1 and the new text, and nothing of turns 2 and 3.
2. The same after a server restart, and with the restart between the new row and its turn.
3. Compress after turn 2, then edit turn 2: the request holds turn 1's own words and no summary.
4. Compress, one more turn, edit that turn: the summary stays.
5. Edit, then edit the edit, then edit turn 1.
6. The log has every old row, byte for byte. The chat's cost does not go down, and the file's total is still known.
7. An edit while the warm engine is still opening.
8. Each refusal: no new row, no command run, and the next plain message still sends the whole chat.
9. A background command started after the message is stopped and wakes nobody; one started before goes on.
10. A chat with a file from before W57: refused for an old message, works for a new one.

**T2. Appearance.**
Files: `theme.ts`, new `zoom.ts`, `main.tsx`, `App.tsx` (theme state and `:603` only), `settings/index.ts`, new `settings/look.tsx`, `tokens.css`, the css files of section 3, `ContextMenu.tsx`, `Dropdown.tsx`, `Pop.tsx`, `Grip.tsx`, `Panes.tsx`, `CanvasView.tsx`. It also deletes the `.waitline` rule (`chat.css:13`) for T3.
Tell the app of a change with one window event from `applyTheme`; a section gets no theme props.
Tests first: `theme.test.ts` (`system` is read, follows the system, and the button leaves it); `settingsRegistry.test.ts` (its group and id lists get the new entry; the search "dark" finds it); new `zoom.test.ts` (the three helpers, and no other source file reads `getBoundingClientRect` or `innerWidth`); new `packages/server/test/look-size.browser.test.ts`: at Small and Big, a right-click menu opens at the pointer, a dropdown sits under its button, the side grip and a canvas block follow the pointer, and the page has no scroll bar of its own at 900 and 1600 px.
Done also: pictures of Chat, Settings and the canvas at both sizes, 900 and 1600 px wide, for the lead.

**T3. Needs you, inside the chat.**
Files: `FeedView.tsx`, `RunLine.tsx`, `runState.ts` (`runLineOf` also gives the step's title while waiting), `shell.ts`, `ChatTabs.tsx`, `runningHere.ts`, the guard's allow list.
Tests first: `runLine.test.ts`, `shell.test.ts`; new `packages/server/test/needs-you.browser.test.ts`: with a question open, the visible words "needs you", "waiting for you" and "your answer" show only in the sidebar row; the hidden status says "Waiting for your answer" once; Stop and "Go to the question" work; the Playbook tab still says it.
`live.browser.test.ts` and `tabs.browser.test.ts` check the old words on the Chat tab: change only those lines.

### Wave 2, after wave 1 is merged

**T4. Edit, app.**
Files: `rows/message.tsx`, `rows.tsx` (the `edit` action gets the row's seq), `Chat.tsx`, `Composer.tsx`, `FeedView.tsx`, `usage.ts`, `runState.ts` (`runView`), new `replaced.tsx` (the bar and the fold) with its css.
- The fold draws the hidden rows with the same parts, only when opened. They have no Edit, Resend or Retry. Restore on a point card stays.
- Ranges that touch make one fold.
- While editing, the box does not write its text over the saved unsent text, so a reload gives the person's own draft back, never a half edit that would go out as a new message.
Tests first: new `replaced.test.ts` (one range, two that touch, an edit of the first message); `paneReady.test.ts` (the event carries the seq, for its own chat only); `chat-actions.browser.test.ts:77` now expects: Edit, change, Send, one visible user message, the fold opens, the old draft is back; Cancel changes nothing; Put files back, then Send; no Edit while running; a refusal keeps the text.

**T5. Pins, and the Inbox badge.**
Files: server `store.ts`, `server.ts`; app `state.ts`, `Rail.tsx`, `ContextMenu.tsx`, `api.ts`, `commandBar.ts`, `App.tsx`.
The badge: `needs` (`App.tsx:700`) leaves out the chats in the panes while the frame shows chats (`chatShown`).
Tests first: new `packages/server/test/chat-pin.test.ts` (kept after a restart, an old database gets the column, archive and unarchive, delete, `updated_at` unchanged, the `chats` event is sent); `state.test.ts` (the group, an empty folder keeps its head, a known chat gets and loses its pin); `commandBar.test.ts`; `sidebar.browser.test.ts` (pin from the menu, reload, a second page sees it without a reload; the badge does not count the open chat, and counts it again on the Memory page).

T4 and T5 share no file. T5 changes nothing in the `message` action.

---

## 6. Open choices, with my pick

| Choice | Pick |
|---|---|
| Switching back to an earlier version | Not now. It can be read and copied. Add it when someone asks. |
| Edit for messages from before W57 | Today's Edit. Guessing the cut by time could send old messages or lose good ones. |
| Background work started after the edited message | Stop it, and name it first. |
| Pin after Archive, then Undo | The pin comes back. |
| Order of pinned chats | Oldest pin first. No dragging. |
| Theme and size: per browser or on the server | Per browser, like the theme now. A small laptop and a big screen want different sizes. |
| Text sizes | 0.9, 1, 1.15. The lead may change the numbers after the pictures. |
| Export | Only what the chat is now, without the hidden messages. |

**Left out:** pin folders, a size slider, moving the 880 px step with the size, a new chat title after the first message is edited (Rename does it).

**Going back to an older Reins:** it counts a `mark` line as damaged, so the chat's total cost shows as unknown there, and it sends the replaced messages again. Nothing is lost, but tell people in the notes.

---

## Lead fixes after the review (these win over everything above)

The whole review is in docs/plan/w57-review.md. Read the points named for your task there.

**T1**
1. Set a `recut` flag in the same step as the edit row is written. `ensureEngine` (`session.ts:1140`) acts on it: wait for `opening`, drop the engine, clear `loaded`, open again, then clear the flag. So a turn that never starts (Stop while it waits for a slot) cannot leave the old engine in use. Test: edit, Stop while held, then a plain message: the request holds nothing of the hidden part.
2. For an edit, read back that the row is in the database before it is shown, before background work is stopped and before the turn starts. If it is not there: refuse in plain words, the text stays in the box, nothing is stopped. Test with a store whose write fails.
3. An edit whose text is any `/command` is refused in the route, also the ones that become a message (`server.ts:262-268`). Test.
4. `memFresh = !sid || recut` at `session.ts:1056`. Test: memory text comes with the edited turn.
5. The `message` row carries the names of the skills that were sent with it.
6. `liveRows` in `contextWindow` keeps `settings` rows (a model switch in the hidden part still counts). `freeSignals` (`learn-signals.ts:42`) reads live rows too.
7. A background result that already waits to wake the chat and belongs to the hidden part is cleared with the edit.
8. The mark is a variable. `save()` never reads the whole log.
9. Test 8 uses a chat without a schedule rule (`takeOver` may write a `settings` row before a refusal).
10. Messages sent while the AI worked (`fromCards` rows) have no Edit, as today. Leave that.
11. Guard: add new fields on new lines (the `Body` type in `server.ts` and `state.ts:25` are on the exact list).
12. CHANGELOG: one entry for the milestone's edit part, with the note on going back to an older Reins.

**T2**
1. `elementFromPoint` (`Panes.tsx:56`, `CanvasView.tsx:242`) takes the raw window point. Convert only for rects and styles. Browser test at Big: a tab dropped on a pane, and a canvas link dropped on a block, land where the pointer is.
2. `tokens.css` already sets `.ico { zoom: 1.3 }` from 1500 px and 1 inside `.canvaswrap`; the page zoom multiplies with it. Do not remove it.
3. The section is named "Appearance", in the group "Look".

**T3**
1. The strip chip is `runningHere.ts:15`; it may have moved, search for the word.
2. The working line hides only while the chat's own turn waits for the person. When a background helper asks and the turn goes on, the line stays.
3. `elapsed.test.ts:48` expects "Waiting for you": change it.
4. Do NOT drop the status bar's words in `shell.ts:41` for every page. Give the function one more input, "this chat is on screen", default false, and drop them only then. T5 passes it from `App.tsx` (`chatShown`).
5. `tabs.browser.test.ts` has no such words: leave it alone.

**T4**
1. The box takes the skills back from the row (T1, point 5).
2. The bar gives no exact file count when a point is missing in the hidden part: "Files changed since then. They stay as they are."
3. The bar names a parallel run that was started in the hidden part and still goes on.
4. While editing: the template chip is set aside like the text, and Now is hidden.

**T5**
1. Pass `chatShown` to the status bar words (T3, point 4). Test: the words are gone in the chat, and there on the Memory page.
2. The `chats` event goes out after pin and unpin only.
3. `App.tsx`'s `stop/rename/archive` line and its type in `commandBar.ts:23` are on the guard's exact list: add new lines, do not change those.

**Waves:** T1 T2 T3, then T4 T5. Leave `no-kind-branch.allow.json` to the lead, T3 too: put the exact lines in the report.
