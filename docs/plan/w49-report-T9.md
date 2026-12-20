# W49 T9 report: nothing fails silently

Worked in `E:\coding\reins-w49-T9` (branch `w49/T9`), the worktree this session was started in, not `E:/coding/reins-wt-w49`. Nothing is committed or pushed. No install was run. Tests ran one file at a time, in the foreground, with temp homes only. `allow.json` is not touched (see "Checks").

## The rule, built once

| Piece | Where |
|---|---|
| The words (`WATCH`), the row type (`WatchRow`), the silence timer (`silenceWatch`), the app's `beatState` | `packages/core/src/watch.ts` (new). The server imports it from `@reins/core`; the app imports the same file by relative path (as `rows.tsx` already does for `viewShape`). No other file writes these sentences. |
| One row type in the chat: `watch`, with `kind` `died`, `silent`, `resumed` or `stopped`, plus `what`, `words`, `last`, `at`, `since` | logged by `session.ts` (`log('watch', ...)`), drawn by `packages/app/src/rows/watch.tsx` |
| Two settings | `silence.showSecs` (default 40, at least 1) and `silence.stopSecs` (default 600; 0 turns the stop off). There is no limit on total time. No Settings screen toggle yet: they are in the settings registry only. |

1. **Death is told to both.** A death is one `watch` row (`kind: died`) whose words say what died, its last line and the time. The agent gets the same words as the tool result, or in the wake message when the turn is over.
2. **Silence is told too.** After `silence.showSecs` with no output the chat gets one `silent` row. The app draws it live: "No output for 40 s", counting up from `since`, with a Stop button. When output comes again, or the call ends, a `resumed` row closes it and the line turns into a plain faint line. After `silence.stopSecs` a tool call is stopped on its own (the turn goes on) and the tool result says "... was stopped by Reins: it gave no output for N s ...".
3. **The app shows when the server is gone or stuck.** The stream now sends a named `beat` event every 2 s (it was a `: heartbeat` comment every 15 s, which a page cannot see). The app notes the time of its last word (a row or a beat). After 5 s with none it shows one bar, "Reins is not answering (12 s)", counting up; when a word comes it shows "Reins is back" for 3 s, with no reload. The server watches the event loop with `perf_hooks.monitorEventLoopDelay`; a stall of 1 s or more writes one line to stderr and to `<home>/stalls.log` with its length, the time it ended and the requests that ran in it (`packages/server/src/stall.ts`). The CLI's stream reader ignores `event:` blocks, so it is not affected.
4. **One place.** All of the above use the one file. The silence timer is the same for the model call and for tool calls.

## Audit

"After" says what this change does. "Not done" means I found the gap and left it.

| What can die or hang | The person sees today | The agent gets today | After this change |
|---|---|---|---|
| Model call: stream sends no bytes | Only the working line. After 120 s the stall rule (`retry.ts` `STALL_MS`) retries once, then an error row | Nothing: the model is the one that is silent | Live "No output for N s" with Stop after 40 s. The 120 s stall rule is unchanged. The agent cannot be told, so for the model call "told" means the row |
| Model call: HTTP error | An error row with plain words (`retry.ts` `WORDS`) | The turn ends | Unchanged, already told |
| Provider CLI dies (claude-sub and the like) | A `turn_failed` row and a note "The AI's session ended (...)" | The turn is over; the next message starts it again | Unchanged. **Not done:** a CLI runs its own tools, so there is no silence watch for it |
| Shell tool with no output | Nothing | Nothing until it ends or times out | Live line after 40 s (its output touches the watch); stopped after 600 s with the reason in the tool result |
| Any other tool the loop runs (fetch, browser, MCP through `reins_call`) | Nothing | Nothing | Same guard as the shell, counted from the start of the call (these tools have no output stream). Only the shell and the model call were tested. **Limit:** a stopped MCP call is let go, not cancelled, because `onAgentTool` takes no signal; the server may go on with it until it answers or its own `timeout` ends it |
| MCP server exits mid-call | Nothing in the chat | "MCP server Fake stopped while answering." (no last line) | One `died` row and the same words as the result, with the server's last stderr line |
| MCP server exits while idle | Nothing (slot goes to `failed`) | A note at the next `reins_find` | Unchanged. **Not done:** no row at the moment it dies |
| Knowl memory process (`mods/memory-knowl`) | Settings > Memory shows the words; the slot retries with a backoff | A call in flight gets "Memory stopped while answering." as its result | Unchanged. **Not done:** no chat row. The fix would be a `died` row in `callBackend` when the answer is that death, but the code cannot tell a death from a plain tool error without matching words, so I left it |
| Helpers in the foreground | The result carries "Not finished: ..." | The same, in the result | Unchanged, already told |
| Background helpers: a helper fails | `bg_ended` said "ended" with no word of the failure; the error was only inside the log file | The wake said "ended" and held the file text | A `died` row; `bg_ended` says "a helper failed: <name>: <why>"; the wake head says "failed" and gives the reason |
| Scheduled jobs, parallel tasks, playbook steps | **Not traced in this task.** I read only that parallel copies that need a decision wake the owner chat (`flushCaps`) | Not traced | **Not done.** They are the next place to apply the rule: a failed job or step should log one `watch` row and wake the chat |
| Event loop frozen (today's 6 to 9 s) | Nothing | Nothing | A stall of 1 s or more leaves a line with the requests that ran in it |
| The app loses the server (stream closed, server gone, or the loop blocked) | "Reconnecting to the server..." only after the stream errors; nothing when the stream stays open but silent | n/a | One bar with the quiet time, then "Reins is back" |

## Tests

Seen failing before the change: the MCP death test (failed with the bare "stopped while answering" and no row), the helper crash test (`item.why` was undefined), the quiet stream browser test (no bar). The three silence tests have no earlier red run: the first run already had the feature half in, and failed on my own variable clash. They fail without the feature by construction (no `watch` row exists anywhere else), but I did not run them that way.

| File | Result |
|---|---|
| `packages/server/test/session-mcp.test.ts` (new case: a fake MCP server that exits mid-call; the row and the result carry the same words and the last line; fixture got a `--die` flag) | 22 passed |
| `packages/server/test/watch-silence.test.ts` (new: a model call with no bytes shows the line and Stop ends it and the line closes; a shell command with no output shows the line, then is stopped, and the next model request holds the "stopped by Reins" words; output that keeps coming shows no line) | 3 passed |
| `packages/server/test/helpers-background.test.ts` (new case: a background helper crashes after the turn ended: item `why`, the row, and `wakeText` head "failed" with the error) | 8 passed |
| `packages/server/test/stall-beat.test.ts` (new: a 600 ms block is reported once; the request trail; the stream sends `event: beat`) | 3 passed |
| `packages/server/test/link.browser.test.ts` (new, Playwright: a quiet stream shows "Reins is not answering (N s)" and then "Reins is back" and both clear; a model call with no output shows the live line with Stop and Stop clears it; a beating stream shows nothing) | 3 passed (needs `packages/app/dist`; I rebuilt it with `vite build`, it is untracked) |
| `packages/app/test/link.test.ts` (new, the bar's pure step) | 1 passed |
| Existing files my change touches: `background-wake.test.ts` 10 passed, `tool-ctx-w33.test.ts` 47 passed, `packages/app/test/registry.test.ts` 21 passed, `packages/core/test/no-kind-branch.test.ts` 30 passed (core and core-copy) | passed |

Both typechecks (`tsc --noEmit` and `tsc --noEmit -p packages/app`) are clean. eslint is clean on every changed and new `.ts` and `.tsx` file.

## Checks

- `no-kind-branch` first failed on names I had used (`done`, `now`, `stop`, `run`, `say`). I renamed them instead of editing the allow list: `ended`, `at`, `onStop`, `words`, `tell`, and `guarded` keeps the original `runIt` lines as they were. `allow.json` is unchanged, so `allow-sync.py` was not needed.
- All changed files keep CRLF; no em dashes in new files.

## Files

New: `packages/core/src/watch.ts`, `packages/server/src/stall.ts`, `packages/app/src/link.ts`, `packages/app/src/rows/watch.tsx`, and the five test files above.
Changed: `core/src/index.ts`, `server/src/loop/engine.ts` (model watch; per-call watch and stop through `guarded`), `loop/shell.ts` and `loop/tools.ts` (`alive`), `mcp/pool.ts` (the death words), `session.ts` (`callMcp`, helpers, `watch` host hook), `background.ts` (`failed`), `server.ts` (beat, stall watch, wake head), `settings.ts`, `mods/types.ts`, `cli/run.ts`, `app/src/App.tsx` and `app.css` (the bar), and the MCP fixture.

## For the owner to decide

- `silence.stopSecs` defaults to 600 (10 minutes) as "default on". A real command that is quiet for longer (a long compile that prints nothing) will be stopped and the agent told; set it to 0 to turn that off. The 40 s line is only a line.
- Stop on a live line stops the whole turn, as the page's one Stop does; it does not stop only the silent call.
- Not done, in order of value: the same row for a Knowl death, an MCP death while idle, and a failed scheduled job, parallel task or playbook step (each needs tracing first); a Settings toggle for the two numbers; silence for CLI engines.
