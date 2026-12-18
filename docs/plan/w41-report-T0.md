# W41 T0 report: app.css split and screenshot harness

## Changed
- `packages/app/src/app.css`: cut down to the base, shell, leftover blocks and shared helpers (helpers sit just before the reduce rule).
- New, moved by the plan's line ranges: `tokens.css`, `chat.css`, `playbook.css`, `providers.css`, `agents.css`, `menus.css`.
- `packages/app/src/main.tsx`: imports the seven files in the plan's order.
- `packages/app/test/tokens.test.ts`: `css` is `tokens.css` plus `app.css`; `sheets()` is recursive.
- One change that is not a pure move: `.bgpop` is now `.pop.bgpop` (app.css). `menus.css` loads after `app.css`, so `.pop`'s 230px would have beaten the 320px of the background popup. No screenshot covers it.
- Moved rules now load after some rules they used to precede or follow. I compared every flipped pair with equal specificity, a shared property and classes that appear together in the tsx; `.bgpop` was the only one that changes a value. That filter is a heuristic.

## Differs from the plan
- The harness is NOT at `E:/bench/w41-shots/`: writing there was refused (no permission in this run). It is at `spike/tmp/w41-shots/zz-shots.browser.test.ts` (gitignored). **The lead needs to copy it to `E:/bench/w41-shots/` before wave 1.**
- Shots are at `spike/tmp/w41-shots/T0/{before,before2,after}/`. The harness got a `SHOTS_OUT` env var; its default is still `E:/bench/w41-shots`.
- `setFixedTime` is used (no `clock.install`). The server's `Date` is also faked, and the seed folders have fixed names under the temp folder.
- Stability also needed Chromium GPU/raster flags and closing a Welcome dialog that can open late.
- `playbook` opens chat C, then the Playbooks side and the `bug-fix` file. Chat C is in chat A's folder.

## Checks
- `before` vs `before2`: 26 of 26 byte-equal. `before` vs `after`: 26 of 26 byte-equal.
- `tsc` root and `packages/app`: clean. eslint on changed files and the harness: clean.
- App tests (forks): 1592 passed, 1 failed: `learned.test.ts:74` expects "(undo on the Memory page)". No component it tests changed here, so it should fail on the base commit too (not run there).
- Browser tests (45 files): 113 passed, 1 failed in the batch run: `memory-page.browser.test.ts:105` (request wait timed out). It passed when run alone, so it looks flaky.
- No test edits beyond the two named above. The harness was out of the test folder for the full browser run.
