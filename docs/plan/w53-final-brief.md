# W53 final review

Read-only review of the whole branch `feat/w53-look` against `origin/main` (`git diff origin/main...HEAD`, leave out docs/plan). Plan: docs/plan/w53-plan.md; its "Lead fixes after the review" section wins. Task reports: docs/plan/w53-report-T*.md. Lead notes: docs/plan/w53-extra-T*.md. Pictures: docs/plan/w53-shots/ (newest folder first), open some with your Read tool, light and dark, small and big.

The owner wants: calm pages, big titles, rounded cards, few things per page, one sidebar, plain words, nothing lost, no slower.

Answer, most important first, each with file:line and the smallest fix:
1. BLOCKING: bugs a person would hit. Look hard at: chat scroll and "Jump to live" (Chat.tsx), folding of finished work (feedGroups.ts, FeedView.tsx: can an error, question or picture be hidden?), the running strip (RunStrip.tsx, runningHere.ts: wrong or double Stop, polling every 3 s in each pane), addresses, reload and Back (viewHash.ts), Inbox counts against the sidebar badge, buttons that are there but not visible (CSS rules shared between pages), Settings search and Learning.
2. Features of the old app that are gone and not listed as dropped in the plan.
3. Lead notes for T6, T10 and T12 that are not done.
4. Keyboard and screen reader: focus after Back, names of buttons, contrast in light and dark.
5. Speed: extra renders or requests with many chats and long chats.
6. Tests that were loosened and now prove too little.
7. What can be deleted: dead CSS, dead code, double helpers.

End with one line: ready to merge, or not and why. Plain words, no em dashes. Do not change any file.
