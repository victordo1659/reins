# W45 "Split layout": write the build plan

You are the planner. Repo E:/coding/reins-wt-w45 (branch feat/w45-split, from main 06057a8: W42 tabs and keys, W43 fewer kinds, W44 Running page are merged). Read-only except one file you write: docs/plan/w45-plan.md. Do not run npm install/ci.

Scope (roadmap E:/coding/reins-wt-w42/docs/plan/w42-roadmap.md "W45, Split layout"; the owner asked for "drag the layout: side by side, four corners"):
- Drag a chat tab onto the left, right, top or bottom half of the main area to split it. The layout is a tree of at most four panes, kept in localStorage, restored on reload; closing the last tab of a pane removes the pane.
- Each pane is a `Chat` with its own tab strip (W42 ChatTabs). One pane is focused; the W42 keys (Ctrl+T, Ctrl+Tab, Ctrl+1..9, Ctrl+W, Esc to stop) act on the focused pane. A chat open in two panes is fine or refused: decide and say why.
- Resizable split bars between panes, and drag handles for the side panel and the Playbook inspector width (kept too). Keyboard resize for accessibility.
- A way without dragging: the tab right-click menu and the command bar get "Split right" / "Split down" / "Move to other pane".
- App only; no server change unless one is truly needed (say why).

House rules (follow them in the plan):
- Every feature is a mod in packages/server/src/mods/<name>/; no mod name outside its folder (no-memory-name test). Registry/data-driven, one file per type, no switch chains. Read packages/server/src/mods/README.md for what kinds exist (W43 has 18).
- Plain short words on screen ("chat", never "session"; "Mods"), no em dashes. Use the W41 tokens (tokens.css); the token test fails on raw sizes or colours. Every setting says "Saved.". Errors are shown (appEvents `say`), never swallowed.
- Guard packages/core/test/no-kind-branch.test.ts uses an exact per-line allow list; builders update entries for real changes (`E:/bench/allow-sync.py` reads the guard output from stdin), never rename code to dodge it.
- Tests are written first and seen failing. Browser tests (Playwright, headless) live in packages/server/test/*.browser.test.ts. Windows, node at /d/nodejs/node; tests one file at a time.
- Builders are Sonnet sessions, about $1 each, one task each, each in its own worktree; waves run in parallel and the lead merges per wave. Two tasks in one wave must not edit the same file: give a file table per task. App files like App.tsx, Rail.tsx, api.ts and server.ts are the usual collisions.

Write docs/plan/w45-plan.md, short and exact (aim under 400 lines):
1. What the user sees (drag targets and the drop preview, the split bars, the pane focus mark, the menu and command bar words), one short list.
2. Code facts with file:line that the tasks depend on (verify each in code: App.tsx tab state and closeTabs, ChatTabs, Chat's props and what it assumes is global (selected chat, unsent text, Esc, focus), the W42 shortcut table, the side panel and inspector toggles, localStorage keys already used).
3. Tasks in waves: goal, files (table), the test first, steps, done-when. About 4 to 6 tasks. Browser tests drive real drags with Playwright mouse moves (headless).
4. Risks and the test that catches each (keys acting on the wrong pane; a deleted or archived chat in a saved layout; two panes polling or streaming the same chat; small windows; keyboard and screen reader use of the bars).
No cost estimates. End your final message with a 10-line summary.
