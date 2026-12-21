# W50 T3 report: the look

## What I took from unslop
- 4 px rhythm: every tool row is one 28 px line, same height, same gap. The icon column lines up.
- Colour only where it means a state: tool text and icons are quiet greys; the tick is `--run`, a failed row is `--bad` with a left bar. Nothing else is coloured.
- Quiet chrome, one full-contrast thing: the answer (`.msg.agent`, `--t1`) is the only full-contrast text in a turn.
- No decoration: the reasoning mark is a CSS dot, no emoji. The only motion is the working line's text (soft fade) and the spinner, both inside the reduced-motion block.

## What changed
- `FeedView.tsx`: no tool fold (every row is a `Bead`). The working line stays while text streams, and its time starts at the turn start (`k.start`, else `sentAt`, else the newest user message), so it equals the turn's time. It says `phrase · time`. Only a check command ("Checking: ...") and the restore wait add words. The Now button, `jump`, `count`, `Elapsed` and the `runLine` prop are gone (the hidden `role="status"` stays). `asked` goes into the row context.
- `rows/engine.tsx`: one `TOOL_ICON` table (`TOOL_ICON[tool] ?? TOOL_ICON[STATE_OF[tool]] ?? 'gear'`; Grep and Glob keep the search icon). Tool row: `data-state` running, done, failed, blocked; the line is cut with an ellipsis, full text in the span's `title` (the summary `title` stays the tool name, other tests look for it); the person's answer mark `.sx-asked`; `✓ 1.2 s` / `✗ failed · 1.2 s` / `✗ blocked`.
- `icons.tsx`: `pen`, `globe`. `rows.tsx`: `Ctx.asked`. `rows/note.tsx`, `rows/say.tsx`: class `sx-reins` (italic and "muted" are gone from the note).
- `chat.css`: tool rows, reasoning, Reins notes, working line pulse, turn head hidden while running, `.toolrun` rules and the Now button rule deleted, spinner is `--run`.
- Tests: `chat-look.browser.test.ts` saves to `docs/plan/w50-shots/after-*.png`; Test B now also has a Bash call (the working line must not show its command), a check that the running turn head words are hidden, and a reduced-motion check. `smoke` and `plain-words` browser tests no longer look for the fold. `vibe.browser.test.ts` expects `phrase · time` (no command). `feedThinking` (Now words gone; working line stays after text) and `registry` (the tick is its own span) updated.

## Numbers (T5's test)
| What | Before (abdf506) | After |
|---|---|---|
| visible feed rows, Test A | 31 | 22 |
| `.composer` height at 520 px, idle / busy | 100 / 208 | 196 / 196 |
| `.cfoot` child heights, busy | 0,28,28,28,28,0,140,28,28,32 | 0,28,28,28,28,0,28,28,32 |
| "you allowed it" | plain text rows | 1 mark on the Edit row |
| turn head, Test A | "Reply 1 · done · 6 s", then "Reply 2 · done · <1 s" | "stopped · 8 s" |
| turn head after Stop, Test B | "Reply 1 · done · <1 s" | "stopped · 2 s" or more |

The composer is the same height busy and idle now, but 196 px at 520 px is taller than the old idle 100. That viewport leaves the chat column about 230 px wide (the sidebar stays open), and T4's wrapping puts each chip on its own line. It is T4's CSS; at normal widths it is one or two lines. Worth a look by the lead.

## Tests
One file at a time, forks for app and server unit tests, threads for browser tests after `npm run build`.
- chat-look.browser: 2 passed (failed on the base, as T5 reported).
- send-indicator 1, horse 1, live 1, vibe 7, plain-words 1, smoke 3 browser tests passed. smoke failed once in one run and passed on two reruns (same build); I did not find a cause.
- feed 48 (47 plus one new), feedThinking 5, seams 11, registry 21, plainWords 15, drive 41: all passed.
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on changed ts and tsx files: clean. CRLF kept (chat.css was normalised back after an edit).

## Done differently, and for the lead
- **Review rows made a stuck turn.** The live test showed "Now: Reply 9 · running" at idle. The background review is a subagent and logs its engine rows (`step: 'review'`, no run) into the chat. They opened a plain turn, which T2's rule (a `by` row never closes a turn) no longer closes. Fix in `feed.ts` `place`: an engine or say row with a `step` string joins an open turn but never opens one. New feed test first (failed, then passes). This is a T2 area; please check it fits.
- `drive.ts` had `callId` twice (T2 and your commit both added it): the interface field and the spread in `askTool`. tsc failed on it, so I removed the second of each. No behaviour change.
- The summary `title` stays the tool name (`summary[title="Edit"]` is used by smoke and plain-words); the full line is on the inner span.
- The memory row case of Test B (review item 9) is not in the test. `store.appendLog` on a running chat does not reach the open page, so it never showed. Test A has the memory row after the message, and the feed unit tests cover the pending case.
- Test B samples only until Stop is pressed: after the click the turn ends and the line goes, a moment before the status bar says idle.
- Reduced motion is checked on `.sx-wtext` (the text that pulses), not on `.sx-working`.
- After Stop, Test B's chat still shows the old stop card ("answered: stop" with "✗ failed" and a Stop chip). That is the existing card, not part of this plan; it reads oddly beside "stopped".
- At the narrowest column (about 230 px) an answered Edit row shows "Edi... you allowe..." and a failed row is tight. Long marks shrink first, the line has a 4 ch minimum. Looked at in `after-feed-narrow.png`.
- Allow list untouched. New kind branches for `allow-sync.py`: `typeof data(row).step` in `feed.ts` `place`, and `check_started` in `FeedView.tsx` `WorkingLine`.
- Screenshots: `docs/plan/w50-shots/after-feed.png`, `after-feed-narrow.png`, `after-start.png`, `after-running.png`, `after-stopped.png`.
- Nothing committed.
