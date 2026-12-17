# W40 T3 report: collected rows and free signals

- New `packages/server/src/learn-signals.ts`: `collect` (:23), `freeSignals` (:39), `inUse` (:56). Pure, imports only the `LogRow` type.
- New `packages/server/test/learn-signals.test.ts` (14 tests) and `test/fixtures/learn/rows.json`.
- Red before the source file existed (the whole suite, module not found); 14 of 14 pass now. eslint is clean.
- `tsc --noEmit -p .`: errors only in T4's `test/review-lessons.test.ts`, none in T3 files.
- `inUse` returns ids (`skill:name`, `playbook:name`) in order of first use. Subagent and review rows are left out.
- `freeSignals` gives one entry per row; `stop` wins over `rule`.
- Left: a stopped reply with no text leaves no tail, so the words after that Stop are not collected and F1 misses them (`ponytail:` note). This follows spec 2.2 as written; the lead may want a Stop card to count as a reply end.
- Left: a steer with attached skills carries Reins' "Load skill:... and follow it." line in the card text, so it is part of `owner`.
