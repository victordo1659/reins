# W42 final review (read-only)

Review the whole W42 "everyday fixes" change on branch feat/w42-fixes in E:/coding/reins-wt-w42: `git diff 4aac884 HEAD -- packages desktop`. You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review. Ignore packages/server/test/zz-* files.

Context: docs/plan/w42-plan.md (v3: the tasks, the owner's six answers at the top, the rules), docs/plan/w42-roadmap.md, and the builders' reports docs/plan/w42-report-T*.md.

Check, with file:line, marking each "checked in code" or "from reading only":
- Each plan task really works end to end: Roles controls, the send indicator, Archive/Undo and Delete (server routes: auth, path checks for playbook delete, what a chat delete removes), collapsible panels, Copy, Retry on every failed reply, Edit and Resend, Esc to stop (never while a menu, dialog, rename box or the command bar is open), unsent text per chat, open-chat tabs and Ctrl+T / Ctrl+Tab / Ctrl+Shift+Tab / Ctrl+1..9 / Ctrl+W (desktop/main.mjs too) and the Alt forms in a browser, the Mods page in five groups (nothing hidden), right-click menus everywhere with confirm before a permanent delete, the full command bar and shortcut list, errors shown instead of swallowed, plain words (chat not session, Mods not Marketplace), Saved on every setting.
- Data safety: delete of a chat or playbook cannot hit the wrong row or file; archived chats keep working after Unarchive; nothing deletes without a confirm.
- Guard dodges: builders sometimes reshaped code to pass the exact-line guard packages/core/test/no-kind-branch.test.ts (renamed `run` to `go`, `stop` to `halt`, a React context instead of a prop in the Schedule job row, duplicated interface declarations). List every one you find and say whether to undo it (with the allow list updated instead).
- Tests whose meaning weakened (compare old and new assertions), and accessibility (roles, names, focus after a menu closes or a tab closes).
- Leftovers: dead code, duplicated helpers, stray files.
Output: verdict (merge / merge after fixes / do not merge), BLOCKING (numbered, evidence, exact fix), non-blocking, unverified. Plain short words, no em dashes.
