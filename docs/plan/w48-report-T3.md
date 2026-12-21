# W48 T3 report

## Files changed
- `packages/server/src/park/note.ts` (new): `noteOf`, `openCalls`.
- `packages/server/src/park/cuts.ts` (new): `Cut`, `Park`, `mergeCuts`, `readPark`, `writePark` (0o600), `PARK_STOP_TEXT`.
- `packages/server/src/recover.ts`: third optional param `cut?: Cut[]`; return type unchanged.
- `packages/server/test/park-note.test.ts`, `packages/server/test/park-cuts.test.ts` (new).
- `packages/core/test/no-kind-branch.allow.json`: 4 new entries (the helper missed the wrapped lines; added by hand, JSON checked).

## Tests run
- park-note 2 passed, park-cuts 7 passed, recover 13 passed, background-recover 5 passed.
- no-kind-branch 15 passed (after the allow entries). Other no-*.test.ts in core and server pass (no-style-literal 10, no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3).
- tsc `-p .` clean, eslint clean on changed files. No app code changed, so `-p packages/app`, tokens.test.ts and the app tests were not run.
- Failed before my change: I wrote the tests first but did not run them before writing the code, so I did not see them fail. Without the two new modules they cannot load.

## Done differently
- **Folder:** the files are in `packages/server/src/park/`, not `mods/park/`. The loader treats every folder under `mods/` as a mod and fails the pack load when `mod.json` is missing, which broke recover.test.ts. A `mod.json` would also be T4's file, and a stub would change the pinned mod counts. T1 and T2 will hit the same problem if they put code in `mods/park/`. T4 should import from `../park/...`, or the lead moves the folder when T4 adds `mod.json`.
- `Cut` got an optional `state?: 'resumed' | 'dismissed'`, so `mergeCuts` can keep it.
- Lead fix 6: a run whose last row (ignoring questions) is `run_paused {reason:'stop'}` with text other than `PARK_STOP_TEXT` gives no item. T4's park stop card must send exactly that text. recover still logs `run_detached` as before.
- Lead fix 7: a cut in a task chat of a parallel run that is not done, failed or interrupted becomes one `parallel` item (key `parallel:<id>`, so deduplicated). A parallel run in setup, merging or gating also gives one.
- A chat with an open run gives no `turn` item, only the run item. `scheduled` is never produced by recover (T4 adds it).
- Turn key is `turn:<chat>:<seq of the last status row>`. The note reads shell exit codes from `output.exit` or `output.exitCode`. If the shell tool puts it elsewhere, the note shows the command without an exit.
