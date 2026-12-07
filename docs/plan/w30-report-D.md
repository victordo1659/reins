# W30 D report: say what a cut output hid, where it hid it

## Which path ran in the figlet run
- `cat figlet.6` was 21,543 characters. The shell's own cut starts at 30,000 (`shell.ts` HEAD 10,000 + TAIL 20,000), so it did not run. The spill in `engine.ts` (over 20,000) did.
- The shell cut (over 30,000) is a live stream cap. No file holds the cut part. The spill then writes the already cut text, so the file lacks it too.

## Changes
- `loop/engine.ts` spill: the note now sits at the cut, before the tail:
  `[Reins: N characters (lines A to B of L) are not shown here. The whole output is in <file>; Read it with offset A and limit (B-A+1), or Grep it, before you rely on what is missing.]`
  - Lines are counted from the full text. A is the line the head ends in, B the line the tail starts in. Both are shown in part, so Read of A to B gets them whole.
  - The end note is dropped, since the cut note says it all.
- `loop/shell-guard.ts`: new `loneFile(command)`, next to the existing command splitting. It finds the one file a command only prints: `cat f`, `less/more f`, `cat f | head/tail/sed/nl`, `sed -n 'X,Yp' f`, after `cd X &&`. It gives up on two files, a redirect, a heredoc, stdin, or any other program. No refusal.
- Spill for a shell call with a lone file adds: `This is a file: Read <absolute path> shows it in pages without a cut.`
- `loop/shell.ts` own cut: now `[Reins: N characters are not shown here and are not saved. Run the command again with its output narrowed (grep, head, sed -n), or send it to a file and Read that, before you rely on what is missing.]`. It says there is no file, because there is none.

## Tests
- `loop-spill.test.ts` (new):
  - 480 lines, 21k+ characters, marker on line 350: the marker is not shown, the note has the right A, B, L, the offset and limit match, the note comes before the tail, and Read with that offset and limit returns the marker line.
  - Shell: `cat page.6` gets the Read hint with the absolute path; a node script printing 24k does not.
  - `loneFile` table: yes for cat, cd and head, sed -n, less; no for make, `make | tail`, `cat a b`, `cat a > b`, heredoc, `cat a | grep`, `sed -n p`, `cd x && make`.
- Updated for the new wording: `loop-spill.test.ts` (path regex, count), `loop-shell.test.ts` (a `CUT(n)` helper for the shell note, 8 spots), `loop-tools.test.ts` (one line: "The whole output").
- Red check: with HEAD's `engine.ts` and `shell.ts` put back, 6 of 9 in `loop-spill.test.ts` failed (including both new engine tests) and 10 in `loop-shell.test.ts` failed. The `loneFile` table test passed there, since `shell-guard.ts` was kept. Both files restored.
- Green: `loop-spill`, `loop-shell`, `loop-tools`: 246 passed, 1 skipped. `tsc --noEmit` and eslint on the changed files: clean.

## Notes
- Detection is best effort. `cat a.txt b.txt`, a `cat` through a variable, or `cat a | grep x` get the cut note but no file hint.
- PowerShell's `cat` is `Get-Content`; the parse reads the command text, so it works on both shells.
- Nothing was staged or committed.
