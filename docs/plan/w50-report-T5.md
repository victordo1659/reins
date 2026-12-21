# W50 T5 report: the chat-look browser test, and the "before" numbers

## What changed
One new file: `packages/server/test/chat-look.browser.test.ts`. No app or server code touched. The `packages/app` build (`npm run build`) was run first so the test sees the base app.

Test A, "a recorded turn reads at a glance": seeds one plain chat with `store.appendLog` and no engine. It follows the plan's row list plus the lead fixes: a `memory` recall row at +2 s (B1), a Reins `note` "The hook fmt added a line." (B5), a `callId` on both tool questions (B2), a stopped `turn_ended` at +8 s and a `by: 'review'` cost row after it. `appendLog` stamps `Date.now()`, so the test sets the clock per row with `vi.useFakeTimers({ toFake: ['Date'] })` and `vi.setSystemTime`, which makes the 8 s real. It asserts everything in the brief (marks, kinds and colours, tool states, icons, one-line summaries with ellipsis at 520 px, "stopped · 8 s") and prints `rows before/after`.

Test B, "send to Stop": `browserLoop([{ text: 'DONE', hangMs: 4000 }], { claudeSub: 'key' })` at 520 x 800. It samples every 100 ms for one `.sx-working` that is the last child of `.sx-rein`, then checks `.cnote` is gone, the placeholder, every `.cfoot` child at most 32 px, prints the composer height, clicks Stop at 2 s, and checks the head says "stopped", at least 2 s, no "done", no "nothing to save", no "<1 s".

Assertions are `expect.soft`, so one base run lists every failure. The exception: in Test A a missing `.row.tool .sx-asked` makes `innerText` wait 15 s and throw, so checks after it do not run on the base. When T3 lands they all run.

Screenshots use the prefix in env `CHAT_LOOK_SHOTS` (default `after`). The base run used `before`, giving `E:/bench/w50/before-feed.png`, `before-feed-narrow.png`, `before-start.png`, `before-running.png`, `before-stopped.png`. The 900 px shot is taken first, then the viewport goes to 520 for the rest of Test A.

## Before numbers (abdf506)
| What | Before |
|---|---|
| visible feed rows for the recorded turn (Test A) | 31 (`.sx-rein li` + `.sx-bead`, visible) |
| `.composer` height at 520 px | 100 px idle, 208 px busy |
| `.cfoot` child heights while busy | 0,28,28,28,28,0,140,28,28,32 (the 140 is `.cnote`) |
| "you allowed it" | the Edit mark is not a `.sx-asked`; the feed has it once as plain text, the Bash auto answer shows as "answered: y (auto)" |
| turn head after Stop (Test B) | "Reply 1 · done · <1 s" |
| turn head in Test A | "Reply 1 · done · 6 s", then "Reply 2 · done · <1 s" |

## Failing assertions on abdf506
Test A:
- feed has "Ran 3 tools: Read line, Grep line"
- feed has "Taking a restore point of the folder first."
- feed has "<1 s" (Reply 2 from the review cost row)
- `.row.tool .sx-asked` count is 0, not 1; then `innerText` times out (15 s), ending the test
- the head also reads "done · 6 s" where the stopped head should read "stopped · 8 s" (the memory row moves the start; B1); this check did not run on the base because of the timeout above

Test B:
- `.cnote` count 1, not 0
- placeholder is "Steer the agent..." not "Steer the agent: it reads this at its next step"
- a `.cfoot` child is 140 px tall
- head is "Reply 1 · done · <1 s", not "stopped" with a time of at least 2 s
- the feed has "done" and "<1 s"

Test B's one-working-line sampling passed on the base (the chat has no memory row; item 9 and the review's extras 5 and 6 are T3's to add to Test B, per the lead fixes).

## Checks
- `chat-look.browser.test.ts`: 2 tests, both fail on abdf506, as intended (`--pool=threads`, after `npm run build`).
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the file: clean.

## Done differently
- I could not open the owner's shots (`E:/bench/w50/shot*.png`): the read was refused. I worked from the plan's text only. T3 still has to look at them.
- The row clock uses fake `Date` around the seeding, since `appendLog` has no `ts` argument.
- Test B's browser is launched in the test itself, so it runs alone with `-t`.
- Memory-row seeding in Test B (non-blocking 9), reduced motion (6) and the Bash-in-turn check (5) were not added: the plan assigns them to T3.
- Allow list: untouched.