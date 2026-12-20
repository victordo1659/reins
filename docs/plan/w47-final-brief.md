# W47 final review (read-only)

Review the whole W47 "Rules that hold" change on branch feat/w47-rules in E:/coding/reins-wt-w47: the diff from main e715a44 to HEAD under packages. You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Context: docs/plan/w47-plan.md (the "Lead fixes after the review" section at the end wins), docs/plan/w47-review.md, the builders' reports docs/plan/w47-report-T*.md.

Check, with file:line, marking each "checked in code" or "from reading only":
- Block for real: every way a tool runs goes through the rule check (API loop, the parallel read batch, subagents and kits, one-off helper engines, reins_call, CLI providers through PreToolUse, scheduled and background chats). Name any path that skips it.
- No way out: the agent or a mod cannot write, turn off, delete or remove rules (rules.json under the home, `/api/rules`, `/api/mods`, `reins mods`, `disabled-mods.json`, editing mod files, a Write through a link). An "ask" rule always waits for a person, even with auto-approve on.
- Fail closed: a bad, slow or huge regex, a broken rules.json, a hook that throws; a rule can never block the person's own messages or Stop.
- Path matching after resolving (`..`, backslashes, case on win32, absolute and outside paths).
- The prompt block: the words go in once, are capped, and keys never show in words, reasons or cards.
- The page (settings/rules.tsx) and the draft from a correction (nothing enforced without the owner's click); plain words, no em dashes, errors shown.
- Tests whose meaning weakened, guard dodges, dead code (the lead's placeholder index.ts for rules must be gone or real), duplicated helpers, mod names outside their folder.

Output: verdict (merge / merge after fixes / do not merge), BLOCKING (numbered, evidence, exact fix), non-blocking, unverified. Short. Plain words, no em dashes.
