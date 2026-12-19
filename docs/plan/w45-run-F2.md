# W45 F2: the playbook canvas drifts off screen with panes

Work in E:/coding/reins-wt-w45 (branch feat/w45-split; you are the only builder now; uncommitted F1 changes in App.tsx, Chat.tsx, TitleBar.tsx, app.css are the lead's and stay).

The bug (a real regression from W45 T4, commit ae3f54d; main and the T3 tree pass):
- `packages/server/test/live.browser.test.ts` fails at :488 every time: after Dismiss, Chat tab, then the Blocks tab, `.blk[data-id="plan"]` is at x = -834 (viewport 1280x720), so the canvas looks empty and the right-click times out.
- A console log of the saved camera each time the Canvas mounts (CanvasView.tsx:118, `cam: saved`) shows the drift. Main: {x:-358}, {x:-358}, undefined, {x:32}, undefined, {x:32}, undefined, {x:32}. W45: {x:-728}, {x:-728}, {x:-1468}, undefined, {x:32}, {x:-358}, {x:-728}, {x:-1468}. So on W45 the camera moves left again by about 370 then 740 px each time: something that reveals or moves a node into view (the Chat "Blocks" link reveal at CanvasView.tsx:170-180, `follow`, or a saved-view write in TextTab.tsx `setView`/`onState`) runs more than once or with a wrong offset now that the Chat sits inside `Panes.tsx` (an absolutely placed `.pane`, App.tsx ~645-672: `restore={on ? editor[cur.cwd] : undefined}`, `onState={(patch) => { if (on) onState(cur.cwd, patch); }}`).

Do: find the root cause (log, compare with main in E:/coding/reins-w45-T3 which is built and passes, but never edit that tree), fix it where all callers route through, and add a test that fails before the fix: the cheapest is a browser test that opens a playbook, goes Chat -> Blocks -> Chat -> Blocks and checks the first block's box stays inside the canvas each time (or the live.browser case itself). Then run live.browser, split, split-f1, split-menu, split-small, tabs, canvas and grips browser tests, all app tests once, both typechecks and eslint on changed files.

Rules: do not commit, push or run npm ci/install. `npm run build` before browser tests (`--pool=threads --maxWorkers=1`, one file at a time). Headless only. Never read a home folder, `.env`, auth files or tokens. Write docs/plan/w45-report-F2.md with the root cause in two lines, files changed, tests with counts.

MCP and memory tools are off in this run; proceed without them. Never background a command and never end your turn while anything still runs: run every test in the foreground with a long timeout.
