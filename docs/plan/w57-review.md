**Verdict: not ready to build as written.** The cut design (one row, marks, nothing deleted) holds: I traced compress before and after the edit, an edit of an edit, wakes and a restart. Six points need small fixes first, and 1 to 3 answer your item 4 question: the old messages can still be sent.

I only read code and ran nothing. I did not open most of the test files the plan names, `api.ts`, `Sidebar.tsx`, or the rest of the css beyond a `vh`/`vw` search.

## BLOCKING

**1. Stop while queued: the old messages are sent later.** `session.ts:1915-1927`
- The plan drops the engine inside the turn's work. In a parallel task's chat waiting for a slot, Stop throws `JobCancelled` and that work never runs.
- The edit row is in the log, but the live engine keeps the old history. The next plain message sends it.
- **Fix:** set a `recut` flag in the same step as the row. `ensureEngine` (`:1140`) uses it: wait for `opening`, drop the engine, clear `loaded`, open again.
- **Test:** edit, Stop while held, then send a plain message.

**2. A failed log write sends the old messages.** `store.ts:476-489`
- "Written or not written, nothing between" is false. `appendLog` swallows a SQLite error and returns the row as if saved.
- The page shows the edit, but `readLog` has no cut, so the model gets everything.
- **Fix:** for an edit, check that the row is in the database before showing it, stopping background work or starting the turn. If it is not, refuse and keep the text.

**3. A command that is a message loses `replaces`.** `server.ts:262-268`
- The plan refuses only commands that are *not* a message. One that is a message calls the action again with `call.body` only, so it goes out as a new message after all the old ones.
- **Fix:** refuse every `item.call` command in an edit, or copy `replaces` into that body. Add a test.

**4. `memFresh` is overwritten.** `session.ts:1056`
- Opening the engine sets `memFresh = !sid`. That is false here and runs after the plan's reset, so memory text in the hidden part is not sent again.
- **Fix:** `memFresh = !sid || recut`.

**5. Skills cannot go back in the box.** `session.ts:1960`, `:2021`
- The `message` row does not hold them, so an edit drops them silently.
- **Fix:** T1 writes the skill names on the row, and T4 reads them.

**6. Dragging breaks at Small and Big.** `Panes.tsx:56`, `CanvasView.tsx:242`
- Both call `elementFromPoint`, which needs window pixels. The plan converts the points passed to it and names neither line, so a tab or a canvas link can drop on the wrong target. (Worked out from the code and your zoom measurement, not run.)
- **Fix:** keep raw points for `elementFromPoint` and convert only for rects and styles. Test a pane drop and a link drop at Big.

## NON-BLOCKING

**Item 4, edit**
- `settings.ts:305,317`: `contextWindow` finds a model switch from `settings` rows. If the switch is in the hidden part, `liveRows` hides it and the old model's window is used. Keep `settings` rows in that read.
- `session.ts:1629,1648`: messages sent while the AI worked become `fromCards` rows, which have no Edit (`message.tsx:12`). Say so in the plan.
- `session.ts:1886-1896`: some jobs leave no `point` row (restore off, same reason twice). The first point can miss earlier changes, so the bar should not promise an exact file count.
- `server.ts:684-709`: a background result already waiting to wake the chat, or a parallel run started in the hidden part, can still report into the edited chat. Clear the first and name the second in the bar.
- `Composer.tsx:222,346`: a template chip changes what Send posts, and Now sends a card. Set the chip aside and hide Now while editing.
- `learn-signals.ts:42`: `freeSignals` reads the rows too; the plan names only `collect`.
- `server.ts:2227,2262`: `takeOver` can write a `settings` row before a refusal. Test 8's "no new row" needs a chat without a schedule rule.
- Keep the mark in a variable. Do not read the whole log on every `save()`.

**Item 1, needs you**
- `App.tsx:795`: the status bar also shows the selected chat on Memory, Inbox and Settings. Dropping the words in `shell.ts:41` removes them there too, against "every other page keeps all its cues". Drop them only when `chatShown`. That needs `App.tsx`, so give it to T5.
- Hiding the working line for any open question also hides it when only a background helper asks and the turn goes on.
- The strip chip is `runningHere.ts:15`, not `:18`.
- `elapsed.test.ts:48` expects "Waiting for you" and will break. Add it to T3.
- `tabs.browser.test.ts` has no "waiting" words to change.

**Tasks and guard**
- No two tasks in one wave share a file, by the plan's own lists.
- The guard matches whole lines. `state.ts:25`, the `Body` type in `server.ts`, `App.tsx`'s `stop/rename/archive` line and its type in `commandBar.ts:23` are on its list. T1 and T5 must add fields on new lines.
- `settingsRegistry.test.ts:11` fails on the new group "Look". T2 already covers it.

**Safety, coverage and size**
- The plan keeps browser tests headless with temp homes. Nothing in it opens a real window or moves the real mouse.
- No planned test stands out as one that would pass before the change. Test 6 mostly guards old behavior, so keep it in the same case as a real edit.
- All four owner asks are covered. The `vh`/`vw` list matches my search.
- **Can be left out:** the `chats` event after close, unarchive and delete. The brief asks only for pins to reach another window.