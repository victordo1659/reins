# W59 F1: fixes after the final review

This is your whole task, not a part of the plan. The review is docs/plan/w59-final-review.md: read it first, check each point in the code, and say so if one is wrong. Your files are the ones these points name, and their tests. Each fix gets a test that fails first, unless it is only words.

1. Review 1a and 1b in full: typed text is never lost or brought back between two windows. Browser tests for both, as the review describes them (edit open in A, type in B, cancel in A; type in A, switch at once, type in B; send in A, switch at once). Also check the plain single window case: a draft is still there after a reload, and typing fast never jumps the caret or drops a letter.
2. "fixing (try 1 of null)" and "redirected (1 of null)": leave out "of N" when there is no limit.
3. Limits page:
   - The Fix rounds hint: "3 unless you change it. Takes 1 to 10. Empty or 0 is no limit."
   - The mouse wheel never changes a field.
   - Move "Fix tries per task" and "New directions per failed task" under More: few people need them. Keep their hints. Give the main view only the limits a person thinks of first.
   - New pictures, dark and light, over the ones in docs/plan/w59-shots/. Look at them.
4. Alerts: read the on/off choice when the alert is made; a tag also for an alert with no chat; a failed lock check counts as "no other window has focus".
5. `desktop/main.mjs:210`: a failed load never prints the address. `node --check` only, never start the desktop app.
6. The tighter pattern in scripts/prompt-sizes.mjs, with a test line that must not pass.
7. CHANGELOG entry for W59 (Limits page, open in new window, the two faults, archive and delete reach every window), and the two old texts that point to the old place of the daily learning limits.
8. `limits.test.ts` gets a case for 0 in Fix rounds, `parallel-fix.test.ts` one for a null limit, `unsent.test.ts` one for when the box takes the text.

Leave out: the browser's own history list.
For every build set REINS_HOME to a fresh temp folder, also for `npm run build`: it ends with `reins doctor`.
Leave `no-kind-branch.allow.json` to the lead: put the exact lines in the report.
