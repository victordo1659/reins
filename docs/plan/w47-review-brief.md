# W47 plan review (read-only)

Review docs/plan/w47-plan.md against docs/plan/w47-plan-brief.md and the real code in E:/coding/reins-wt-w47 (packages/server/src/mods, packages/core/src, packages/app/src, tests). You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Check, with file:line, marking each finding "checked in code" or "from reading only":
- Every code fact in the plan is true.
- What the user sees matches the brief (Rules page, blocked call in chat, Try it, draft rule from a correction).
- Safety first: a rule check runs for every tool path (API loop, parallel batch, subagents, CLI providers through their PreToolUse); the agent and mods cannot write, turn off or delete rules; a bad or slow regex cannot hang a turn; nothing is enforced without the owner's approval; no rule can block the user's messages or Stop; keys never show in rule text or reasons.
- Parallel tasks never edit the same file in one wave (engine.ts, hooks.ts, session.ts, server.ts, App.tsx likely).
- Tests: each block, each pass and each refusal has a test that would fail if it broke, including one real loop turn with the fake provider.
- Missing steps a builder would trip on (tokens test, plain words test, allow list, Saved., shown errors).
Output: verdict (build / build after fixes / do not build), BLOCKING (numbered, evidence, exact fix), non-blocking. Keep it short. Plain words, no em dashes.
