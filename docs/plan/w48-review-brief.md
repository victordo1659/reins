# W48 plan review (read-only)

Review docs/plan/w48-plan.md against docs/plan/w48-plan-brief.md and the real code in E:/coding/reins-wt-w48 (packages/server/src/mods, packages/core/src, packages/app/src, tests). You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Check, with file:line, marking each finding "checked in code" or "from reading only":
- Every code fact in the plan is true.
- What the user sees matches the brief (comes back by itself on a fixed port, park, Resume card, missed jobs, layout).
- Safety first: a resumed turn never repeats a write, shell command or send that already ran; something stopped on purpose is never resumed; only one server after login; no secrets in park notes; no resume loop after a crash at start; no model call on park or resume by default.
- Parallel tasks never edit the same file in one wave (serve.ts, server.ts, session.ts, desktop/main.mjs, App.tsx likely).
- Tests: each behaviour and each refusal has a test that would fail if it broke, including a real kill of the server mid-turn and a restart.
- Missing steps a builder would trip on (tokens test, plain words test, allow list, Saved., shown errors).
Output: verdict (build / build after fixes / do not build), BLOCKING (numbered, evidence, exact fix), non-blocking. Keep it short. Plain words, no em dashes.
