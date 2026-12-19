# W43 final review (read-only)

Review the whole W43 "Fewer kinds" change on branch feat/w43-kinds in E:/coding/reins-wt-w43: `git diff 28861a0 HEAD -- packages`. You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Context: docs/plan/w43-plan.md (section 5 lead fixes win over the task text), docs/plan/w43-review.md (the plan review), the builders' reports docs/plan/w43-report-T*.md.

Check, with file:line, marking each "checked in code" or "from reading only":
- The final 18 kinds are the only ones registered; no reader in packages/server/src or packages/app/src still asks for an old kind name (`'block'`, `'condition'`, `'card'`, `'check'`, `'protocol'`, `'vibe'`, `'guidance'`, `'agent-style'`, `'skill-source'`, `'mcp-source'`) as a mod kind. A string that means something else (a step kind, a view kind, the finder's word) is fine; say which.
- Old files keep working: an old user mod folder of each old kind, an old export, an old share file, a saved playbook naming step and condition ids, trust hashes before and after `reins mods migrate`, saved runs' kindVersions. Is each covered by a test that would fail if it broke?
- Wires (old protocols) never show as model providers, in the picker, Settings > Providers, key pills, login, doctor, `/api/state`.
- The migrate command: backup, temp write and rename, restore on failure, re-trust only what was trusted, link folders, a second run.
- Tests whose meaning weakened (compare old and new assertions), guard dodges (code renamed to pass no-kind-branch), dead code left by the merges, duplicated helpers.
Output: verdict (merge / merge after fixes / do not merge), BLOCKING (numbered, evidence, exact fix), non-blocking, unverified. Short. Plain words, no em dashes.
