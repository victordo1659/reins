# W46 plan review (read-only)

Review docs/plan/w46-plan.md against docs/plan/w46-plan-brief.md and the real code in E:/coding/reins-wt-w46 (packages/server/src/mods, packages/core/src, packages/app/src, tests). You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Check, with file:line, marking each finding "checked in code" or "from reading only":
- Every code fact in the plan is true.
- What the user sees matches the brief (search hits open the chat at the hit, Files side and viewer, Recent folders, Playbooks and Memory without a chat).
- Safety first: the route seam cannot let a mod shadow a core route or skip auth; search and files never read outside the chat's folder, into the Reins home, `.env`, key files, or through a symlink or junction; big and binary files; search cost on big logs.
- Parallel tasks never edit the same file in one wave (server.ts, mods/types.ts, App.tsx, commandBar.ts, Rail.tsx are likely collisions).
- Tests: each behaviour and each refusal has a test that would fail if it broke; browser tests for the Files side and search.
- Missing steps a builder would trip on (tokens test, plain words test, allow list, Saved., shown errors).
Output: verdict (build / build after fixes / do not build), BLOCKING (numbered, evidence, exact fix), non-blocking. Keep it short. Plain words, no em dashes.
