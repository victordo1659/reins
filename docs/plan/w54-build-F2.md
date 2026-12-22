# W54 F2: what the first real run showed

The lead ran the built mod on the real driver on 2026-12-22, with the owner's yes, on a test window and on DirectX info. Read packages/server/src/mods/cua-driver/ first.

**Worked:** windows, read, zoom, button by name, x,y click on a 10 px mark, set_value and type_text with Vietnamese letters, 20 typing steps in 3.3 s, a password box (the read shows `password` and never its value), an app opened by the driver survives Stop and chat close, Stop in the middle of a batch (5 of 20 words typed, still 5 after 3 s), refused `do` after Stop until a new read, the background never moved the mouse, foreground put the mouse back.

**Did not work:**
1. A button that opens a dialog, pressed in the background, froze a Windows Forms app: the step answered after 6 s with "The app's handler had not returned after 4s, which usually means it opened a modal dialog", and from then on every read of any window of that app gave `elements=0`. An x,y click in the background on the same button hung for the full 90 s. The freeze stayed after the driver was restarted. In DirectX info the same kind of press worked, so it depends on the app. With `foreground: true` the press took 1.2 s and the dialog could be read and used.
2. In a frozen app `type_text` is refused in both modes. A foreground x,y click was still sent.
3. A background click on a list item by name set it as selected on screen, but the app did not notice (its own event never came). An x,y click worked, and so did a click by name followed by the Down key.

**Do:**
- Agent text (the tool description, as few words as you can): a button that opens a dialog goes in its own `do` with `foreground: true`; after picking a list row, check that the app reacted, and if not click the row by x,y.
- When an answer of `read` or `do` says `elements=0`, or carries the "handler had not returned" words, add one line of ours: the app is frozen by a dialog opened in the background; close or confirm the dialog with an x,y click and `foreground: true`, and press buttons that open dialogs with `foreground: true`. Match the driver's text in one place, with a test on both real texts.
- One batch that hangs costs 90 s. Lower it to 30 s plus 3 s for each step, at most 90.
- README: move what worked from "Not checked yet" to checked, with the date, and add the three limits in plain words. Still not checked: a real press of Esc (the watch ignores keys sent by a program, so only a person can test it).
- Tests first, on the fake driver.

Rules: tests first and see them fail; run only the tests your task names or touches, one file at a time (CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1; browser tests --pool=threads, headless, after npm run build); both typechecks (tsc --noEmit -p . and -p packages/app) and eslint on changed files, never at the same time as a build; leave packages/core/test/no-kind-branch.allow.json to the lead (put the exact lines in the report); temp homes only, never the owner's home or running server; never open a real window, never run the desktop smoke, stub pickFolder in browser tests; plain words, no em dashes, keep CRLF; write files with your Write/Edit tools, never through PowerShell; read a file before you edit it; do not commit, push, or run npm ci/install; never run git checkout/reset/stash/clean on files you did not make.

Do not start the real driver. Write docs/plan/w54-report-F2.md: what changed, tests with counts and which were seen failing first, anything done differently or not done.
