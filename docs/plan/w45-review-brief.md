# W45 plan review (read-only)

Review docs/plan/w45-plan.md against docs/plan/w45-plan-brief.md and the real code in E:/coding/reins-wt-w45 (packages/server/src/mods, packages/core/src, packages/app/src, tests). You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Check, with file:line, marking each finding "checked in code" or "from reading only":
- Every code fact in the plan is true.
- What the user sees matches the brief (drag to four sides, at most four panes, kept and restored, split bars, side panel and inspector width, menu and command bar ways without dragging).
- The W42 keys and Esc act on the focused pane only; unsent text, scroll and the chat stream stay right when a chat moves between panes or shows in two.
- A saved layout naming a deleted or archived chat, a pane whose last tab closes, small windows.
- Accessibility: split bars have a role, a name and keyboard resize; focus is visible and moves sensibly.
- Parallel tasks never edit the same file in one wave (App.tsx, ChatTabs.tsx, Chat.tsx, shortcuts.ts, commandBar.ts, layout CSS are likely collisions).
- Tests: real drag browser tests that would fail if it broke; tests whose meaning would weaken.
- Missing steps a builder would trip on (tokens test, plain words test, allow list, Saved., shown errors).
Output: verdict (build / build after fixes / do not build), BLOCKING (numbered, evidence, exact fix), non-blocking. Keep it short. Plain words, no em dashes.
