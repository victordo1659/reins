# W42 plan review (read-only)

Review docs/plan/w42-plan.md on branch feat/w41-look against docs/plan/w42-plan-brief.md, docs/plan/w41-audit.md (direction and exact tokens), docs/plan/w41-mockup.html and the real code (packages/app/src, packages/app/test, packages/server/test/*.browser.test.ts). Do not change files. You can only Read, Glob and Grep: do not run commands or fetch URLs. Your final message is the review.

Check, with file:line, marking each finding "checked in code" or "from reading only":
- Every code fact the plan states is true (files, selectors, tests it says will break, the `R` at Activity.tsx:24, the variables in app.css, which CSS files each screen uses).
- Tokens first really works: can T1's token file plus token-only test land without breaking every other CSS file at once (an allowlist or a staged switch)? Is the token-only test exact (raw px font sizes, raw hex colours, off-grid spacing) and not easy to fool?
- Parallel tasks never touch the same file, including shared CSS files (app.css, chips.css, menu.css, dropdown.css) and shared components. Name any file two tasks in one wave both touch.
- Test meaning: for each test the plan changes, is the new check the same check? Flag any that would silently stop guarding something (scroll follow in live.browser 266/276, the cost format guard drive.test.ts:102, settings section navigation, keyboard paths).
- Risks the plan missed: light theme contrast, the Playbook canvas block colours, focus rings, dialogs, the chat input and log height, Windows font rendering, anything that changes layout timing in browser tests.
- Over-building: anything not needed for "looks designed, same features".
- Sizes: each task fits one Sonnet medium session ($3 to $8); the estimate.
Output: verdict, BLOCKING (numbered, each with evidence and the exact fix), non-blocking, cuts, unverified. Plain short words, no em dashes.

Also check docs/plan/w42-roadmap.md: every item of the owner list and of E:/bench/w42-audit-out/final.txt has a milestone, nothing dropped. Check the six owner choices the planner listed are sensible defaults.
