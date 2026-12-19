# W44 plan review (read-only)

Review docs/plan/w44-plan.md against docs/plan/w44-plan-brief.md and the real code in E:/coding/reins-wt-w43 (W44 builds on this tree) (packages/server/src/mods, packages/core/src, packages/app/src, tests). You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Check, with file:line, marking each finding "checked in code" or "from reading only":
- Every code fact in the plan is true.
- What the user sees matches the brief (every live thing with time and cost, why jobs wait, background history, take back control, auto-approve per job, run list with chat links, Run now feedback, Watch).
- Safety: auto-approve must apply only inside that job's own chat and never widen approvals elsewhere (fence, folder limits, the chat's other turns after a user takes over); Stop and Take back control hit the right thing.
- The roll-up route: auth, cost of polling, no secrets or full logs in it, and whether it should be a mod.
- Parallel tasks never edit the same file in one wave (App.tsx, Rail.tsx, api.ts, server.ts, SchedulePage.tsx, the scheduler mod are likely collisions).
- Tests: each behaviour has a test that would fail if it broke; browser tests exist for the page; tests whose meaning would weaken.
- Missing steps a builder would trip on (tokens test, plain words test, allow list, Saved., shown errors).
Output: verdict (build / build after fixes / do not build), BLOCKING (numbered, evidence, exact fix), non-blocking. Keep it short. Plain words, no em dashes.
