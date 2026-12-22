# W57 final review

Read-only review of the whole branch `feat/w57-gaps` against `origin/main` (`git diff origin/main...HEAD`, leave out docs/plan). Plan: docs/plan/w57-plan.md; its "Lead fixes after the review" section wins. Reports: docs/plan/w57-report-T*.md. Notes: docs/plan/w57-extra-T*.md.

Answer, most important first, each with file:line and the smallest fix:
1. BLOCKING. Look hardest at editing a message: can the model still get replaced messages (restart, compression, Stop while queued, an edit of an edit, a second window, helpers, the review, learning)? Can an edit lose the person's text, files, skills or unsent draft? Can background work be stopped although the edit was refused? Is anything in the log changed or deleted?
2. Pins: another window, archive and undo, delete, an old database, keyboard.
3. Appearance: popups, menus, drags and the canvas at Small and Big, also with the bigger sizes from 1500 px; "Same as Windows" changing live.
4. "Needs you": is a cue gone for a person on another page or chat, or for a screen reader?
5. Lead fixes and notes that are not done.
6. Speed with long chats: how often are the live rows worked out?
7. Tests that prove too little. What can be deleted.

End with one line: ready to merge, or not and why. Plain words, no em dashes. Do not change any file.
