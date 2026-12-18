# W42 T6 report: unsent text per chat, upload chips

## Files changed
- `packages/app/src/unsent.ts` (new): `readUnsent`, `writeUnsent` (300 ms debounce), `flushUnsent`, `clearUnsent`, `pruneUnsent`. `pagehide` flushes.
- `packages/app/src/Composer.tsx`: text starts from `readUnsent(id)`; an effect writes every change (empty clears at once); unmount flushes; `EDIT_MESSAGE` listener sets text, caret at end, focus; upload chips (`Uploading <file>`, `aria-busy`, spinner) from a `files` list that replaces the `uploading` counter.
- `packages/app/src/chips.css`: `.mchip .spin` (token colours, reuses `sx-spin`, turns only when motion is allowed).
- `packages/app/test/unsent.test.ts` (new), `packages/server/test/unsent.browser.test.ts` (new).

## Tests
- Red first: `unsent.test.ts` failed at import (no `unsent.ts`); `unsent.browser.test.ts` failed "Matcher did not succeed in time".
- Green now: unsent.test.ts + tokens.test.ts 56/56 (2 files); unsent.browser 1/1; media, palette, start-panel browser 7/7; the five guards 48/48 (7 files); all of packages/app/test 1652/1652 (133 files).
- `voice-input.browser.test.ts` does not exist in this tree, so it was not run.
- tsc `-p .` and `-p packages/app`: clean. eslint on changed files: clean.

## Screenshots
`spike/tmp/w42-shots/T6/before/` and `.../after/` (chat-empty, palette, both themes). Harness deleted.

## Done differently
- `pruneUnsent` exists and is tested but is **not called**: it needs the chat ids, and App.tsx is not T6's file. The lead (or T7, which prunes on state change in App) should call `pruneUnsent(ids)`.
- No separate upload-chip test: the plan lists none. Existing media test passes.
- Text is written in an effect on `text`, so every path (typing, refill, voice, Edit) is kept.
