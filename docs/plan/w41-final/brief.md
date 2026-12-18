# W41 final review (read-only)

Review the whole W41 "look" change on branch feat/w41-look in E:/coding/reins-wt-w41: `git diff c60570f HEAD -- packages` (71 files). You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review. Ignore packages/server/test/zz-shots.browser.test.ts if you see it (a throwaway harness).

Context: docs/plan/w41-audit.md (direction and exact tokens), docs/plan/w41-plan.md (v2, the tasks and rules), docs/plan/w41-mockup.html (the look), and the builders' reports docs/plan/w41-report-T*.md. The rule was look only: every feature, route, label meaning, keyboard path and the order of things stays; no new dependencies.

Check, with file:line, marking each "checked in code" or "from reading only":
- Behaviour changes hidden in a look change: removed or renamed accessible names, roles, labels a user or a test relies on; keyboard paths (focus order, Escape, Enter, arrow keys in menus and the More menu); anything no longer rendered; changed money or number formatting (the brief cost format must not hide a real cost; budgets and receipts keep 4 decimals).
- Tests whose meaning weakened: every changed test file (compare old and new assertion; flag any that now passes for a broken app).
- The token test (packages/app/test/tokens.test.ts): can a raw size or colour still slip through? Is ALLOW really empty and the pending marker gone everywhere?
- Light and dark: tokens defined for both; contrast of text roles, the focus ring and the accent on both backgrounds (compute WCAG ratios from the hex values).
- CSS bugs: selectors that now hit more than intended (like the `.logo` case fixed in the lead commit), z-index or overflow that could clip menus or popovers, fixed heights that can overlap on two-line text, rules made dead by the split.
- Leftovers: dead CSS classes, unused tokens, duplicated rules across the split files.
Output: verdict (merge / merge after fixes / do not merge), BLOCKING (numbered, evidence, exact fix), non-blocking, unverified. Plain short words, no em dashes.
