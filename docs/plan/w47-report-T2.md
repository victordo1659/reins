# W47 T2 report

## Files changed
- `packages/server/src/mods/rules/rules.ts` (new): `readRules`, `writeRules`, `checkRules`, `validate`, `promptBlock`, `suggestCheck`, and the `Rule` types.
- `packages/server/test/rules-match.test.ts` (new): 22 tests.
- `docs/plan/w47-report-T2.md` (this file).

No app code changed, so the app tests were not run. No allow-list change was needed.

## Tests run
- `rules-match.test.ts`: before the code, it failed to load (no `rules.ts`); after, 22 of 22 pass.
- Guards: `core/test/no-kind-branch` 30, `no-style-literal` 10, `no-cli` 3, `no-emdash` 1, `no-login` 13, `no-memory-name` 4, `no-provider-name` 3. All pass.
- `tsc --noEmit -p .` is clean. eslint is clean on both files. `-p packages/app` and `tokens.test.ts` were skipped (no app change).

## Done differently
- Lead fix 4 is in: paths go through `path.resolve(cwd, p)`, then `relPath`, forward slashes, lower case on win32 (glob lower-cased too). Tests cover `./a/../secret/x`, `.\secret\x`, `SECRET/x` (win32 only), an absolute path, and a path outside the folder.
- Review non-blocking item on slow regex: each regex is built inside the vm from its source text, and a call has a 300 ms total budget, then a block. Tested with 100 bad rules.
- `checkRules` returns `{ block: "Blocked by rule: <words>" }` or `{ ask: "<words>" }` (the plain words). T3/T4 add `Rule: ` for the card reason.
- `readRules` returns `{ rules: [], error }` on a broken file (the shape T5 expects). It checks each rule's shape only. Pattern validity is checked in `validate` on save, and at check time a bad pattern blocks (fail closed).
- Helpers (`relPath`, `globMatcher`, `isValidGlob`, `has`) are passed in as an argument, as the plan says. `folderKey` is imported from `growth-types.ts`.
- An empty `check` (`{}`) counts as prompt only.
- `suggestCheck` adds `\b` only at an end that is a word character, so a command like `foo()` still matches.
