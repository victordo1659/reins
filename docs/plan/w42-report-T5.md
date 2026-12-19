# W42 T5 report: Copy, Retry, Edit and resend, Esc to stop

## What changed
- `copy.ts` (new): `copyText` (clipboard, else hidden textarea and `execCommand`), `CopyButton({ text, name })`. The name becomes `Copied` for 1.5 s, `say('Copied.', { calm: true })`, `say('Could not copy.')` on failure. No live region.
- `rows.tsx:13-16`: `Actions` gets `retry?`, `resend?`, `edit?`. `FeedView.tsx:157-163`: the three added to `stable.act`.
- `rows/engine.tsx`: `Copy reply` after the speaker (no wrapper, so the speaker markup the md tests match is unchanged); `Copy output` beside the `pre.result` in the opened bead.
- `Md.tsx`: each fenced block is wrapped in `.codewrap` with `Copy code`.
- `rows/message.tsx`: `Copy message`; `Edit` (title says the edit is a new message) and `Resend` on the user's own messages (not "from your cards"), idle only. Drawn only when a `ctx` is given.
- `rows/turn_failed.tsx`: `The reply failed: <error>`, `Retry` when `act.retry` is given and the chat is idle.
- `Chat.tsx`: `act.retry/resend/edit` (`again()` posts text, media refs, tags, skills as Composer does; `edit` dispatches `EDIT_MESSAGE`); the capture-phase Escape listener with all five conditions, calling `stopSession`.
- `chat.css`: `.acts`, `.codewrap`, `.copy-btn` (24 px ghost, shown on hover and focus, always tabbable). Tokens only.

## Tests
- Red first: `copy.test.ts` failed to load `../src/copy.js` (no such file). `chat-actions.browser.test.ts` against the old build: Copy reply (click timeout), Retry (`waiting for ... Retry`), Esc in the box (idle never came) failed. The two Esc tests (command bar, rename box) pass on the old build too, by design: they guard against a wrong fix.
- Green: `copy.test.ts` 3/3; `chat-actions.browser.test.ts` 5 passed, 1 skipped (Edit, needs T6; the lead removes the skip).
- Guards (7 files, 48 tests) and `tokens.test.ts`: pass. `tsc -p .` and `-p packages/app`: clean. eslint on changed files: clean.
- At risk: `smoke` 3/3, `live` 1/1, `media` 1/1, `question-media` 1/1. `read-aloud.browser.test.ts` is in `packages/app/test` (not server) and passed in the app run.
- All app tests (`--project app`): 133 files, 1650 tests, **2 fail** (see below). `m3-task-Z-rows` passes, no golden changed.

## Failing tests I do not own (not edited, lead decides)
- `packages/app/test/login.test.ts:59`: `'turn failed: boom'` -> should be `'The reply failed: boom'` (the plan's wording change; same meaning).
- `packages/app/test/growthRows.test.ts:52-54`: "a user message row has no button" -> now has `Copy message` (and Edit/Resend when idle), which the plan requires. Suggest it checks `not.toContain('data-grow')` and no button other than those.

## Done differently, and why
- **A failed turn is only drawn as its own row for a login failure.** `feed.ts:234-240` hides every other `turn_failed` and shows it as the turn's "failed (...)" line instead. So `Retry` and the new words show only on login failures today. Showing them on the plain failure line needs `feed.ts` (not T5's file). The Retry browser test seeds a login failure for this reason.
- **Stop (Esc) title not added.** The Stop buttons are in `Composer.tsx` and `RunLine.tsx`, not in T5's file list. Esc works; the title `Stop (Esc)` is left for T6 or the lead.
- **No new icons.** `icons.tsx` is not T5's, so Copy uses the existing `mem` (page) glyph and `tick` when copied; Edit, Resend and Retry are small text chips.
- `.acts` reserves its row under a user message (opacity, not display), so user bubbles are about 30 px taller. Say if you want it overlaid instead.
- The seeded Retry test needs `page.reload()` after `appendLog`.

## Screenshots
`spike/tmp/w42-shots/T5/before/` and `.../after/`: `chat-light`, `chat-dark`, `failed-light`, `failed-dark` (.png). Actions show on hover, so the shots show only the taller user bubble.

## Files changed
`packages/app/src/`: `copy.ts` (new), `rows.tsx`, `FeedView.tsx`, `Md.tsx`, `Chat.tsx`, `chat.css`, `rows/engine.tsx`, `rows/message.tsx`, `rows/turn_failed.tsx`. Tests: `packages/app/test/copy.test.ts`, `packages/server/test/chat-actions.browser.test.ts` (both new). Harness deleted.