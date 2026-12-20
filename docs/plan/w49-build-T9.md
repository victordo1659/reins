# W49 T9: nothing fails silently

Work in E:/coding/reins-wt-w49 (branch fix/w49-first-day), wave 2. The plan is docs/plan/w49-plan.md; this brief adds one task.

Owner: "when something crash, the agent or user wont even know and waste bunch of time until ask again". Today: background shell jobs already wake the chat when they end (background.ts:103 `bg_ended`). Everything else is unchecked. First audit, then fix with one shared rule:

Audit (write the table into the report: what can die or hang, what the person sees today, what the agent gets today), at least: the model call (stream stops with no bytes, HTTP error, provider CLI dies), a tool call that hangs (shell with no output, MCP call, fetch, browser), an MCP server that exits mid-chat (mcp/pool.ts:249-257, mcp/client.ts:39), the Knowl memory process (mods/memory-knowl), helpers and background helpers, scheduled jobs, parallel tasks, playbook steps, the event loop itself (today's 6-9 s freezes), and the app losing the server (stream closed, server gone).

The rule, built once and used by all of them:
1. **Death is told to both.** When anything a chat owns dies or fails, the chat gets a visible row in plain words (what died, the last line of its output or error, the time), and the agent gets it as the tool result or as a wake message if the turn already ended, so it can react without being asked.
2. **Silence is told too.** A model call or tool call with no new output for a while shows a live "No output for 40 s" on its row (time grows), with Stop next to it; after a longer bound the agent is told in its tool result that the call was stopped for silence (a setting; default on, no hard limit on total time).
3. **The app shows when the server is gone or stuck.** The app's stream has a heartbeat; when it is missed (server gone, or the event loop blocked) the app shows one bar: "Reins is not answering (12 s)" and then "Reins is back" without a reload. The server logs any event-loop stall over 1 s with the stack area if cheap (`perf_hooks.monitorEventLoopDelay`), so a freeze like today's leaves a trace.
4. One place for the words and the row type; no per-kind copies.

Tests first (each fails today): a fake MCP server that exits mid-call (the chat row and the tool result say so); a fake model stream that stops sending (the silence line appears, Stop works, the agent is told); a shell tool with no output (silence line); the app with a stream that goes quiet (the bar shows, then clears); a background helper that crashes after the turn ended (the chat is woken with the error).

Rules: do not commit, push, or run npm ci/install. Temp homes only, never the owner's home. Run only the tests your change touches, one file at a time. Both typechecks and eslint on changed files. Plain words, no em dashes, keep CRLF. Write docs/plan/w49-report-T9.md.
