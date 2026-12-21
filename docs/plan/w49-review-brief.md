# W49 plan review (read-only)

Review docs/plan/w49-plan.md against docs/plan/w49-plan-brief.md and the real code in E:/coding/reins-wt-w49 (packages/server/src/mods, packages/core/src, packages/app/src, tests). You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Check, with file:line, marking each finding "checked in code" or "from reading only":
- Every code fact in the plan is true.
- Each root cause is really the cause (checked in code), and each fix is measured before and after.
- Speed: nothing new waits on memory, Knowl or the restore point before the person's message shows or the model is called; no fix adds a model call.
- Parallel tasks never edit the same file in one wave (App.tsx, Chat.tsx, session.ts, server.ts likely).
- Tests: each fix has a test that fails today.
- Missing steps a builder would trip on (tokens test, plain words test, allow list, Saved., shown errors).
Output: verdict (build / build after fixes / do not build), BLOCKING (numbered, evidence, exact fix), non-blocking. Keep it short. Plain words, no em dashes.
