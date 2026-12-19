# W43 plan review (read-only)

Review docs/plan/w43-plan.md against docs/plan/w43-plan-brief.md and the real code in E:/coding/reins-wt-w43 (packages/server/src/mods, packages/core/src, packages/app/src, tests). You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Check, with file:line, marking each finding "checked in code" or "from reading only":
- Every code fact in the plan is true.
- The kind list: is each merge right for a user, and is any plainly redundant kind left unmerged?
- Old files keep loading: an old user mod folder, an old export, a saved playbook naming old step or condition ids, trust hashes after `reins mods migrate`. Is each covered by a test that would fail if it broke?
- Parallel tasks never edit the same file in one wave (kinds.ts, loader.ts, registries, allow list, PACK.md are likely collisions).
- Tests whose meaning would weaken (kind-count tests, the no-kind-branch guard lists).
- Missing steps a builder would trip on (bundled mod rewrite, the app's kind maps, docs).
Output: verdict (build / build after fixes / do not build), BLOCKING (numbered, evidence, exact fix), non-blocking. Keep it short. Plain words, no em dashes.
