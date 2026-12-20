# W49 "First day": fix what the owner hit in his first real session

You are the planner. Repo E:/coding/reins-wt-w49 (branch fix/w49-first-day, from main 2988337 plus W48 wave 1 is NOT in it). Read-only except docs/plan/w49-plan.md. Do not run npm install/ci.

The owner used Reins for real for the first time (Windows, Brave, real ~/.reins with 168 Hermes skills, Knowl, a big folder D:/coding/reins). His words: "20s for a yo is not good", "i think a lot more man this is not good". Facts measured by the lead from the real chat log (chat 6b2af661417a, seconds from creation):

1. **"yo" took 24 s.** 61.12 message logged; 75.22 the memory recall row (Knowl, "Recalled 9 notes, 558 tokens, 1740 ms" but logged 14 s after the message); 84.86 the reply (Haiku 5.5, 17,125 input tokens for "yo"). No tools ran; the recall block with nine notes and Useful/Not useful buttons looks like tool noise to him. Known: Knowl's first query after a reboot takes ~17 s (process start + initialize 3.4 s), later ones 1.5-2 s (abstaining queries scan archives). Find where the other seconds go (recall before send, the Knowl process start, restore point, prompt build with 168 skills, engine open for claude-sub) and fix each: a greeting or short chat line must not wait on memory (recall in parallel with the send or skipped for trivial messages, with a timeout); Knowl warmed at server start; the 17k-token prompt for "yo" cut (what is in it?). Target: a "yo" reply starts in under 3 s after the model's own time.
2. **His message did not show** until the reply was nearly there; the page showed "Working 4 s" and "Thinking 17 s" with no user row. The server logged the message at once (61.12). So the app shows server rows late: find why (event stream lag, a full log reload per event, the feed waiting for a row it gets late). Show the person's own message at once (optimistic row, replaced by the server row).
3. **The Auto-approve toggle is slow or "not working".** The log shows 7 `settings {autoApprove:true}` rows in 0.35 s (he clicked again and again) and one false then true. The switch is controlled by server state (Chat.tsx:326 `checked={autoApprove}` with a `post`), so it only moves when the event comes back; same root as 2. Make it move at once and fall back with the error words if the save fails.
4. **The folder picker takes 1-3 minutes** ("A folder window opened on your computer..." then nothing for minutes). server/src/picker.ts runs a PowerShell IFileDialog script each time. Measure it; make it open in about a second (for example keep it warm, or a compiled helper, or Windows' own dialog through a faster route), and offer an in-app path box plus the Recent folders as the fast path.
5. **Drag and drop chats into panes does not work** the way he asked: he drags chats from the side list; W45 only takes tabs. Let a chat row in the side list (and a search hit) be dragged onto a pane edge or into a pane, same drop rules as tabs.
6. **The scroll bars look ugly** (the side list's native bar with arrows sits off the edge, screenshot). Thin themed bars that fit the W41 tokens, in every scrolling area, light and dark.
7. **Noise in a new chat:** two "Model set to ... The whole conversation goes to it as input." notes appear before the first message (he only picked a model). Before the first message a model change says nothing.

House rules (follow them in the plan):
- Every feature is a mod in packages/server/src/mods/<name>/; no mod name outside its folder (no-memory-name test). Registry/data-driven, one file per type, no switch chains. Read packages/server/src/mods/README.md for what kinds exist (W43 has 18).
- Plain short words on screen ("chat", never "session"; "Mods"), no em dashes. Use the W41 tokens (tokens.css); the token test fails on raw sizes or colours. Every setting says "Saved.". Errors are shown (appEvents `say`), never swallowed.
- Guard packages/core/test/no-kind-branch.test.ts uses an exact per-line allow list; builders update entries for real changes (`E:/bench/allow-sync.py` reads the guard output from stdin), never rename code to dodge it.
- Tests are written first and seen failing. Browser tests (Playwright, headless) live in packages/server/test/*.browser.test.ts. Windows, node at /d/nodejs/node; tests one file at a time.
- Builders are Sonnet sessions, about $1 each, one task each, each in its own worktree; waves run in parallel and the lead merges per wave. Two tasks in one wave must not edit the same file: give a file table per task. App files like App.tsx, Rail.tsx, api.ts and server.ts are the usual collisions.

- Test scope: builders run only the tests their task touches, never the whole suite.
- No default limits of any kind (0 = none) unless the owner sets one.
- Every fix must be measured: say the time before and after on the same machine.

Write docs/plan/w49-plan.md, short and exact (aim under 300 lines):
1. Each problem: the measured or traced root cause with file:line (verify in code; say what you could not confirm), and the fix.
2. Tasks in waves: goal, files (table), the test first (a test that fails today), steps, done-when with a measured time where it is about speed. About 5 to 7 tasks.
3. Risks and the test that catches each (an optimistic row that duplicates or never clears; a toggle that shows on while the server says off; recall skipped when it mattered; a drop from the side list that opens a chat twice).
No cost estimates. End your final message with a 10-line summary.
