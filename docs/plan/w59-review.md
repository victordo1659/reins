**Verdict: fix four things, then build.** All six owner asks are covered, and points 3 and 4 are correctly marked done. No file is shared between A, B and C. No planned test opens a real window or moves the mouse. I only read code and ran nothing.

## BLOCKING

1. **app/App.tsx:300: deleting an archived chat leaves a dead page** (T1 step 6, T2)
   - DELETE will now send `chats` before its own reply. That event has an empty id (App.tsx:197), so the first re-read drops the chat but skips the `gone.includes(id)` branch. When the real id arrives, `gone` is already empty.
   - The prune effect (556) saves chats that have a tab. An archived chat opened from its fold has none, so the page stays on "Select a chat." instead of the front door. Any other window showing that chat gets the same.
   - **Fix:** in T2, test and use `view.current.selected` instead of `id` in that branch. Add a browser check: delete an open archived chat, and the front door shows in both windows.

2. **server/finder.ts:414: the size table would blame the wrong part** (T3 step 1)
   - The MCP head line is `MCP tools (put the prefix in front of the name):`. It does not equal the group `MCP tools`, so by the plan's rule it and every server line count to the kind above, usually Playbooks. That hides the very number this script is for.
   - **Fix:** a head is a line that starts with `<group>:` or `<group> (`. Test it with an MCP server and a playbook, and check both sizes.

3. **server/parallel-wave.ts:208-220: "None" is false for `jobs.redirects`** (section 2.1)
   - By default (`fixTries` null, `fixRounds` 3) null redirects means **no** new directions: line 219 needs `cap === 0`. It means no limit only when `fixTries` is set or `fixRounds` is 0.
   - Setting `fixTries` alone therefore also turns on unlimited planner runs.
   - **Fix:** no engine change. Add a hint: "Empty: no new directions while Fix rounds is the limit, else no limit." The hint at `fixTries` must say this too.

4. **app/test/replaced.test.ts: the 5a test cannot pass as written**
   - The file uses `renderToStaticMarkup`, and the repo has no jsdom. Each call is a fresh mount, so `useMemo` never reuses anything and the test stays red after the fix.
   - **Fix:** use a new test file with the small hook store of learned.test.ts:15-26 plus a keyed `useMemo`, and count calls to a mocked `feed`.

## NON-BLOCKING

**Tests**
- **chat-pin.test.ts:58** expects 0 events after archive and unarchive ("for pins only"). It must become 2. The plan names the file but not this line.
- **settings.browser.test.ts:26-27** (section labels and ids) also needs Limits. The plan lists only :146 and :215-226.
- **park.browser.test.ts and split-small.browser.test.ts need no storage change.** Both seed localStorage before the app first loads, and `shared` is still written, so park:90 holds too. Drop that "to update" item; split-small only gets the new Inbox check.
- **windows.browser.test.ts:** the draft check needs the `document.hasFocus` stub too, since headless pages can all report focus. For "neither has focus", also fire `blur` so the lock is released.
- **The "no `action: 'allow'`" check** passes today. Keep it as a guard, but do not count it as fail-first.

**Limits page**
- **`jobs.groups` (settings.ts:67)** is a limit a person can set: most tasks of one group at once, none by default. The plan never names it. Add it to the "not on it" list with a reason; it is a map, not one number.
- **The line "Reins has no limit unless you set one here."** is untrue beside Fix rounds = 3. Use "Empty means no limit."
- **`jobs.fixTries`, `jobs.redirects` and `parallel.fixRounds`** take only 0 to 10 (settings.ts:22). Set `max` on the fields, because the server's refusal does not give the range.

**Wrong reference**
- Section 2.4 cites StatusBar.tsx:253-265, but the file has 54 lines. The words come from shell.ts:34 and usage.ts:48. The claim itself is right.

**Known edge to list in 2.2**
- Park sends only this window's tabs (App.tsx:342), so an idle chat open only in the second window gets no park note.

**Can be left out**
- The storage edits to the two browser tests above. I found nothing else worth cutting.

I have no write or ExitPlanMode tool in this session, so there is no plan file; this printout is the review.