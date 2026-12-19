# W44 "Run center and Schedule": write the build plan

You are the planner. Repo E:/coding/reins-wt-w43 (branch feat/w43-kinds: main 28861a0 plus W43 "Fewer kinds", merging soon; W44 builds on it). Read-only except one file you write: docs/plan/w44-plan.md. Do not run npm install/ci.

Scope (from docs/plan/w42-roadmap.md "W44, Run center and Schedule"; the file is at E:/coding/reins-wt-w42/docs/plan/w42-roadmap.md if missing here), plus audit items A8, A9, A11, A12, A14:
- A "Running" rail item lists every live thing with elapsed time and cost: chat turns, playbook runs, parallel tasks, scheduled runs, background jobs, holds. Why a job waits (A8, `GET /api/jobs` has it). Finished background jobs keep their output and a history (A14).
- One read-only server roll-up `GET /api/running` joining `/api/state`, `/api/jobs`, `/api/background`, `/api/parallel`, `/api/cron`, so the page polls once. Put it where the house rules say (a mod if it can be; say why if not).
- Rows use the W42 right-click menu (ContextMenu.tsx `useRowMenu`): Open as tab, Stop, Take back control (A9, `POST /api/holds/:name/stop` exists), Open log.
- Scheduler mod: `Job.autoApprove` (`mods/scheduler/jobs.ts`), applied where `run.ts` starts the chat (approvals in that chat follow the job's rule); the run list per job with "Open the chat" ("chat deleted" when gone) (A11); Run now says "Started" with a link (A12).
- "Watch" opens a scheduled run's chat as a tab, where steering already works.

House rules (follow them in the plan):
- Every feature is a mod in packages/server/src/mods/<name>/; no mod name outside its folder (no-memory-name test). Registry/data-driven, one file per type, no switch chains. Read packages/server/src/mods/README.md for what kinds exist (W43 has 18).
- Plain short words on screen ("chat", never "session"; "Mods"), no em dashes. Use the W41 tokens (tokens.css); the token test fails on raw sizes or colours. Every setting says "Saved.". Errors are shown (appEvents `say`), never swallowed.
- Guard packages/core/test/no-kind-branch.test.ts uses an exact per-line allow list; builders update entries for real changes (`E:/bench/allow-sync.py` reads the guard output from stdin), never rename code to dodge it.
- Tests are written first and seen failing. Browser tests (Playwright, headless) live in packages/server/test/*.browser.test.ts. Windows, node at /d/nodejs/node; tests one file at a time.
- Builders are Sonnet sessions, about $1 each, one task each, each in its own worktree; waves run in parallel and the lead merges per wave. Two tasks in one wave must not edit the same file: give a file table per task. App files like App.tsx, Rail.tsx, api.ts and server.ts are the usual collisions.

Write docs/plan/w44-plan.md, short and exact (aim under 400 lines):
1. What the user sees (the Running page rows and words, the Schedule changes), one short list.
2. Code facts with file:line that the tasks depend on (verify each in code: the five routes and their shapes, where a scheduled run starts its chat, where approvals are decided, the background job store, the hold stop route).
3. Tasks in waves: goal, files (table), the test first, steps, done-when. About 5 to 7 tasks.
4. Risks and the test that catches each (auto-approve must never widen approvals outside that job's chat; a stopped or deleted chat; polling cost).
No cost estimates. End your final message with a 10-line summary.
