# W54 plan brief: computer use that is fast and exact

Write docs/plan/w54-plan.md in this worktree (E:/coding/reins-wt-w54, branch feat/w54-computer, from main 37801aa). Plan only, no code changes.

## What the owner said (2026-12-22)
"OpenAI dropped a thing called Skydive ... computer use of Hermes and Reins is really stupid ... that thing makes it flawless like a human controlling it ... maybe find an open source alternative ... we want to keep it lightweight and the most accuracy possible."

## Facts found so far (from web pages and a repo clone; check what you rely on)
- Skydive (OpenAI, 2026-12-14; Windows since 12-18) streams live video of the screen into GPT-6.1 Terra. OpenAI reports about 2 minutes per OSWorld 2.1 task against 11 before, with SIMILAR accuracy. So its gain is speed, from a streaming model. OpenAI has not documented an API for it. Our models get screenshots, so a video stream is out of scope.
- Microsoft Hybrid Computer Use (HCU), MIT, cloned read-only at E:/coding/hcu-ref. It reads the accessibility tree with short refs, runs up to 64 actions in one call with waits inside, returns a diff, and refuses an action when the target or layout changed. Its README reports, on Windows Agent Arena (111 tasks, GPT-5.4), 80.86% against 71.89% for CUA Driver at 50.6% lower cost. These are its authors' numbers, not ours.
- Windows build of HCU needs Go and .NET 8 (docs/PLATFORMS.md).

## Reins today
packages/server/src/mods/computer: index.ts (329 lines), helper.ts, Native.cs (950 lines, compiled by helper.ps1), coords.ts, cursor.ts. One tool `computer`, ONE action per call: screenshot, windows, elements, click, type, key, drag, scroll, wait. It already has: background delivery that leaves the owner's mouse alone, Esc to stop, a per-chat lock, a drawn agent cursor, a refusal to type saved keys. Find its tests too.

## Decide first, with reasons
A. Ship HCU as an optional MCP mod.
B. Bring its ideas into our own computer mod: batch, waits inside the call, diff, short refs that go stale, target check before input.
C. Both or a mix.
Weigh: install size, extra runtimes, start time, background delivery (HCU's own docs say it targets a desktop the agent has to itself), our safety features, upkeep. The lead leans to B. Read HCU's code and docs before you agree or not. If you copy any code, keep its MIT notice.

## The plan must cover
1. The tool's new shape, with the exact schema and example calls and answers. Keep old single-action calls working.
2. Which text the agent gets back, with a size limit per call, so a step costs fewer tokens than a screenshot.
3. When to use elements, when to use pixels, and zoom into a region for small targets. One coordinate rule, and high-DPI and more than one monitor handled.
4. Safety: Esc and the owner's mouse stop a batch midway and say which steps ran; approvals still work for a batch (show every step, not just the first); saved keys are never typed; stale target means nothing is sent.
5. Web pages: when the agent should use the browser tool instead.
6. Measuring: a small fixed set of tasks on a test window that we own, counting success, calls, tokens and seconds, old tool against new.

## Rules
- Hard rule from the owner: "never run anything that drives the real mouse or keyboard or opens real desktop windows". So automated tests use fakes at the helper boundary. Look at what the current tests do. Any check that needs the real desktop goes in a separate list for the owner to start himself.
- It stays a mod in mods/computer; no mod name outside its folder; no kind lists (guard: packages/core/test/no-kind-branch.test.ts). No new npm dependencies.
- No default limits on the agent's work; a cap per call is fine.
- Plain short words, no em dashes, keep CRLF.
- Split into tasks for parallel builders with no shared files. Each task: files, exact changes, tests that fail first, done check.
- List open choices with your pick; do not stop to ask.
