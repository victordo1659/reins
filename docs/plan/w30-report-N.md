# W30 N report: playbook note at the end, stricter hints

## 1. Playbook note comes at the end of the job
- Cause: `bigJobNote` was a `hostNotes` hook. The engine asked it after every tool round, so it fired the first time the job passed 10 calls and 3 files, mid-job. Once per user message. At the end nothing was sent.
- Change (`engine.ts`): when the model answers with no tool calls, the engine asks `hostNotes(true)` once per turn. If it returns notes, they go in as a user message and the loop runs one more round. Mid-round calls pass no argument, as before.
- Change (`session.ts`): `bigJobNote(final)` returns nothing unless `final` is true. It is once per chat (a `bigNoted` flag, was once per user message). Same bar for big (10 calls, 3 files) and same no-note after a draft. The text lost "so far".
- `fake-engine.ts`: only the type of `hostNotes` (`final?: boolean`).
- The tool `reins_suggest_playbook` is not in `FIXED_TOOLS`, it is loadable. So "load tool:reins_suggest_playbook with reins_load, then call it with reins_call" is right and stays.
- Tests:
  - `loop-host-notes.test.ts`, new case: the final answer gets one more round with the note; asked `[undefined, true]`; 3 requests; the note is in the third. Red without `engine.ts`: the turn ends with "first end".
  - `session-helpers.test.ts`, the large-job case: no note mid-job, one note on final, none a second time, none after a new user message. Red without `session.ts`: the old mid-job note comes back.

## 2. Stricter keyword hints
- The floor already asked for 2 telling words in name and line. A long task message shares 2 by chance.
- Change (`finder.ts`, `scan`): the number needed is `2 + floor(distinct message words / 20)`. Short messages still need 2. Exact triggers and exact names are untouched.
- Test (`finder.test.ts`): I did not have the exact jq message (it was elided), so I wrote a recreate-from-scratch task of about 55 distinct words. It meets the explain template on "project", "test" and "nothing" and gets no hint. A short "Please explain this project and how to test it" gets the hint, and so does the long task with an explain request added. Red without `finder.ts`: the long task gets `playbook:template-explain`.
- Limit: this is a rule of thumb. A very long message that really does match 5 or more words still hints.

## Checks
- Green: `loop-host-notes`, `finder`, `session-helpers` (62 tests), `agent-tools` and `loop-clear` (53 passed, 3 skipped).
- tsc and eslint on the changed files: no output (clean).
- Red check done one source file at a time (HEAD version put back with `git show`, then mine restored). The first try with all three at once broke on file encoding, so I redid it per file. The working tree matches my edits.
