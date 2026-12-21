# W48 "Park and resume": write the build plan

You are the planner. Repo E:/coding/reins-wt-w48 (branch feat/w48-park, from main 2988337: W42 to W47 merged). Read-only except one file you write: docs/plan/w48-plan.md. Do not run npm install/ci.

Why (owner, after a PC restart): "every time I want to restart my computer or go away ... when we come back ... nicely resume the work". Facts seen today: after a Windows restart the Reins server was simply gone until started by hand (the desktop app has a login item through `desktop.tray`, desktop/main.mjs:30 and tray.mjs:56, but the plain server has none); it came back on a new port (52549, then 62810, then 49301), so links and bookmarks break; chats and logs survive in the store, but a turn, playbook run, parallel run or background job cut by the restart is not picked up again.

Scope:
- Comes back by itself: Reins starts at Windows login (and macOS) whether used through the desktop app or the plain server, with one setting; a fixed port by default (reuse the last one, fall back only when taken) so the address does not change.
- Park: one action (button, command bar, `/park`, `reins park`) and an automatic park on Windows shutdown, sleep or log off when the OS gives the signal: it stops new work, lets each running turn reach a safe point or stops it, and writes a short "where we are" note per open chat (what it was doing, what is done, what is next, what was running) from the chat log, with no model call needed (a cheap model may polish it only if the owner turns that on).
- Resume: on the next start, a Resume card lists what was cut (clean park or crash/power loss, told apart), per item: Resume (the turn continues from the log with the note as context; a playbook or parallel run goes on from its last finished step), or Dismiss. Missed scheduled jobs while off: a per-job choice (run once now, or skip), default run once.
- The open layout (tabs, panes, open file) is already restored; check it is, and that the Resume card fits it.
- Cheap and fast: no model call on park or resume by default; the note comes from data already in the log.

House rules (follow them in the plan):
- Every feature is a mod in packages/server/src/mods/<name>/; no mod name outside its folder (no-memory-name test). Registry/data-driven, one file per type, no switch chains. Read packages/server/src/mods/README.md for what kinds exist (W43 has 18).
- Plain short words on screen ("chat", never "session"; "Mods"), no em dashes. Use the W41 tokens (tokens.css); the token test fails on raw sizes or colours. Every setting says "Saved.". Errors are shown (appEvents `say`), never swallowed.
- Guard packages/core/test/no-kind-branch.test.ts uses an exact per-line allow list; builders update entries for real changes (`E:/bench/allow-sync.py` reads the guard output from stdin), never rename code to dodge it.
- Tests are written first and seen failing. Browser tests (Playwright, headless) live in packages/server/test/*.browser.test.ts. Windows, node at /d/nodejs/node; tests one file at a time.
- Builders are Sonnet sessions, about $1 each, one task each, each in its own worktree; waves run in parallel and the lead merges per wave. Two tasks in one wave must not edit the same file: give a file table per task. App files like App.tsx, Rail.tsx, api.ts and server.ts are the usual collisions.

- Test scope: builders run only the tests their task touches, never the whole suite.
- No default limits of any kind (0 = none) unless the owner sets one.

Write docs/plan/w48-plan.md, short and exact (aim under 350 lines):
1. What the user sees (going away, restarting, a crash, coming back), one short list.
2. Code facts with file:line the tasks depend on (verify each in code: how serve picks its port and writes serve.lock, desktop login item and tray, how a turn, a playbook run (phase, ENDED_PHASES session.ts:208), a parallel run (server.ts ~121, ~1196) and background jobs are stored and what they look like after a kill, the scheduler's missed-run behaviour, the layout restore, how a chat can continue from its log).
3. Tasks in waves: goal, files (table), the test first, steps, done-when. About 4 to 6 tasks.
4. Risks and the test that catches each (a resumed turn redoing a write or a shell command that already ran; resuming something the owner stopped on purpose; two servers after login; a fixed port taken by another app; secrets in park notes; a resume loop after a crash at start).
No cost estimates. End your final message with a 10-line summary.
