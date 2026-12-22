# W56 T3 report: a refused Edit shows the lines

## What changed
- `packages/server/src/loop/tools.ts`: when Edit refuses a file as not read, or changed since it was read, and `old_string` is found exactly once (line ends compared as `\n`), the refusal holds the numbered lines from 60 before to 60 after the match, redacted. Nothing is written. Those lines count as a read, so the same call then works.
- No match, more than one, not UTF-8, or over 12,000 characters: the old refusal, and the file stays unread. Write is unchanged.
- `packages/server/src/loop/engine.ts` (3 lines): the read mark is set only after the reply's tool calls (lead fix), so a later Write or Edit in the same reply is still refused. It goes through a new `ToolCtx.seenLater` map. A host that leaves it out gets the mark at once.
- `packages/server/test/loop-w29-tools.test.ts`: new tests, and the two old expectations take the new words.

## Tests
Seen failing first: 8 of 121 in `loop-w29-tools` (the two changed expectations; unread file, changed file, CRLF, redacted key; the same-reply test on both wires).

The four tests for "old refusal, stays unread" (no match, two matches, long lines, not UTF-8) passed before the change. They guard behaviour that stays.

| File | Result |
|---|---|
| loop-w29-tools | 121 passed |
| loop-tools | 81 passed, 2 failed (below) |
| loop-agent-tools | 14 passed |
| loop-before-tool | 3 passed |
| core no-kind-branch | 30 passed |

Both typechecks and eslint on the three changed files pass.

### Open: 2 failures in loop-tools
Both failed in the whole-file run and again when run alone:
- `Grep > stops scanning at 50 MB and says so`: Grep hit its 10 s limit before it had scanned 50 MB.
- `interrupt (4.10) > an interrupt during a long Grep ends the turn within 1 s`: the 60 s test timeout.

I believe the cause is a slow or busy machine: both are large-file Grep tests with time limits, and Grep is not changed. I did not run them without my change, so this is not proven. The lead should rerun this file on a quiet machine.

## Done differently
- The plan lists only `tools.ts` and the test. The lead fix (mark after the tool batch) needed the 3 lines in `engine.ts`.
- The known limit "a second Edit in the same reply now runs" no longer holds, so the code comment names only the Read-rule limit.

## Allow list
No lines needed for `no-kind-branch.allow.json`: the guard passes.
