# W57 F1: fixes after the final review

This is your whole task. The review is docs/plan/w57-final-review.md: read it first, check each point in the code, and say so if one is wrong. Your files are the ones these points name, and their tests.

Must fix, each with a test that fails first:
1. B1: Edit during an upload, a send, a recording or its writing out is refused in plain words. Nothing is sent by itself, nothing is lost.
2. B2: Edit on an old message while editing gives the draft's files, skills and template back first.
3. B3: with Changes or a file open, the chat does not count as on screen: the status bar words, the Inbox count and the tab's mark stay. Test in needs-you.browser.test.ts.
4. An edit is refused while a question is open: "Answer the open question first, then edit." Nothing is written or stopped.
5. After a restart between the edit's row and its turn, the memory text is sent again.
6. The learn pass reads the skills in use from the live rows only.
7. Leaving the chat while an edit is being sent does not bring edit mode back.
8. Keyboard focus stays on the chat's row after Pin and Unpin.

Also:
9. Speed: `liveRows` remembers its result per array (WeakMap), only if you have checked every caller and no rows array is added to in place. If one is, use useMemo in the app instead. `editFacts` in a useMemo.
10. Delete the unused `wait` horse: the state, its CSS and keyframes, the halo, and its word in the horse test. Search for other uses first.
11. CHANGELOG: one line each for pins and Appearance.
12. Pictures at 1600x900, dark: the edit bar over the box, and the "Earlier version" line closed and open. Save them in docs/plan/w57-shots/ as edit-bar.png, earlier-closed.png, earlier-open.png. Look at them and fix what is cut or crowded.

Leave out: the open fold's redraw, and split panes in a small window.
Do not commit pictures in docs/plan/w50-shots. Leave no-kind-branch.allow.json to the lead: put the exact lines in the report.
