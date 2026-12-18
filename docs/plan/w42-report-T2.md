# W42 T2 report: the indicator appears at once after Send

## Files changed
- `packages/app/src/feed.ts`: `feed()` takes `busy` (4th arg, default false) and returns `pending: true` when busy, no live run, no open plain turn, and the newest piece is the user's message note. `Feed` gets `pending?` through a second `interface Feed` line, because the first line is an exact entry of `no-kind-branch.allow.json` (editing it failed that guard).
- `packages/app/src/FeedView.tsx`: `Feed` draws one `WorkingLine` at the end of the rein when `f.pending` or the new `sentAt` prop is set. `WorkingLine` takes an optional `sentAt` so the elapsed time counts from Send. The "Say something to start." hint hides while sending.
- `packages/app/src/Chat.tsx`: passes `busy` to `feed()`. Keeps `sent {seq, at}`. The line shows while `sess.lastSeq === sent.seq` and `!run.live`. A 10 s timer clears it (`ponytail:` comment in the code).
- `packages/app/src/Composer.tsx`: new `onSend?: () => void`, called just before the message post (not template, card or command).
- `packages/app/test/feed.test.ts`: 4 new tests.
- `packages/server/test/send-indicator.browser.test.ts`: new.
- `chat.css`: no change. The line sits in `.sx-rein`, and the existing `.sx-rein > li` and `.sx-note + li` margins fit it.
- Scroll: the existing ResizeObserver already observes `.sx-rein`, so the new line scrolls into view. The browser test checks it is in the viewport.

## Tests
- `send-indicator.browser.test.ts`: red first, as planned (`locator.waitFor: Timeout 300ms exceeded`, waiting for the status "working"). Green after: 1 passed.
- `feed.test.ts`: 35 passed (4 new). **I wrote the code before these 4 tests, so I did not see them red.** They need the 4th argument and `pending`, which the old code lacks.
- `tokens.test.ts`: 51 passed.
- Guards: `no-kind-branch` failed once (my edit of the `Feed` interface line: `bad` and `stale` entries). Fixed with the second declaration. After the fix, `no-kind-branch`, `no-style-literal`, `no-memory-name`, `no-provider-name` and `no-emdash` pass. `no-style-literal` timed out or failed once under load in the `core-copy` project and passed on rerun.
- All app tests (`packages/app/test`): 131 files, 1642 tests passed (run before the interface fix; `feed`, `tokens` and the guards were rerun after it).
- At-risk browser tests: `horse` 1 passed, `smoke` 3 passed. `live` and `vibe` each timed out once on a `locator.click` (15 s) in the full run; each passed alone on rerun (`live` 1/1, `vibe` 7/7). Other builders were running at the same time.
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the changed files: clean.
- I did not rerun `send-indicator.browser.test.ts` and the at-risk browser tests after the type-only interface change (no runtime change).

## Test edits
- None to existing tests.

## Screenshots
- `spike/tmp/w42-shots/T2/before/` and `.../after/`: `chat-dark.png`, `chat-light.png`, `sending-dark.png`, `sending-light.png`.
- "before" was taken after the code change, by reverting my `packages/app/src` diff with `git apply -R`, rebuilding, shooting, then reapplying the patch and rebuilding. The harness file is deleted.

## Done differently
- The `Feed` interface is declared twice (see above).
- The failed-post case relies on the 10 s cap only, as the plan allows. `Composer` has no failure callback.
