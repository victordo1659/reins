# W46 "Find and open": write the build plan

You are the planner. Repo E:/coding/reins-wt-w46 (branch feat/w46-find, from main b127f60: W42 to W45 merged: tabs and keys, 18 mod kinds, Running page, split panes). Read-only except one file you write: docs/plan/w46-plan.md. Do not run npm install/ci.

Scope (roadmap E:/coding/reins-wt-w42/docs/plan/w42-roadmap.md "W46, Find and open", audit items A4, A10, A24; the owner asked for "file explorer, viewer and search inside chats"):
- First, a route seam for mods: a `route` ability (the scheduler's `api` generalised) so a mod can serve its own `/api/...` paths, with the same auth and Host/Origin checks as every route. The no-kind-branch guard stays green.
- The `chat-search` mod: `GET /api/search?q=` over stored chat logs (text of messages and replies, not tool noise), hits in the command bar that open the chat at the hit.
- The `files` mod: list and read under the chat's folder, using `confine` and the home guard as the existing file route does. The app gets a Files side with a tree (lazy, big folders capped) that opens a file in the existing `FileViewer`; a file opened in a pane.
- A Recent folders menu by New chat; Playbooks and Memory pick a recent folder when no chat is open (A10, A24).

House rules (follow them in the plan):
- Every feature is a mod in packages/server/src/mods/<name>/; no mod name outside its folder (no-memory-name test). Registry/data-driven, one file per type, no switch chains. Read packages/server/src/mods/README.md for what kinds exist (W43 has 18).
- Plain short words on screen ("chat", never "session"; "Mods"), no em dashes. Use the W41 tokens (tokens.css); the token test fails on raw sizes or colours. Every setting says "Saved.". Errors are shown (appEvents `say`), never swallowed.
- Guard packages/core/test/no-kind-branch.test.ts uses an exact per-line allow list; builders update entries for real changes (`E:/bench/allow-sync.py` reads the guard output from stdin), never rename code to dodge it.
- Tests are written first and seen failing. Browser tests (Playwright, headless) live in packages/server/test/*.browser.test.ts. Windows, node at /d/nodejs/node; tests one file at a time.
- Builders are Sonnet sessions, about $1 each, one task each, each in its own worktree; waves run in parallel and the lead merges per wave. Two tasks in one wave must not edit the same file: give a file table per task. App files like App.tsx, Rail.tsx, api.ts and server.ts are the usual collisions.

Write docs/plan/w46-plan.md, short and exact (aim under 400 lines):
1. What the user sees (the search hits in the command bar and where a hit opens; the Files side; the file viewer; Recent folders; Playbooks and Memory without a chat), one short list.
2. Code facts with file:line that the tasks depend on (verify each in code: the scheduler `api` route seam in mods/types.ts and server.ts, `confine` and the home guard near server.ts `/api/file`, `FileViewer`, the command bar sources, how logs are stored and read (store.ts), where New chat picks a folder, what Playbooks and Memory need a chat for).
3. Tasks in waves: goal, files (table), the test first, steps, done-when. About 5 to 7 tasks.
4. Risks and the test that catches each (search and files must never read outside the chat's folder or into the Reins home, `.env`, keys or other secrets; search cost on big logs; a route seam that lets any mod serve any path; huge or binary files; symlinks and junctions out of the folder).
No cost estimates. End your final message with a 10-line summary.
