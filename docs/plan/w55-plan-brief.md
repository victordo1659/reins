# W55 plan brief: Usage page and live chat size and cost

Write docs/plan/w55-plan.md in this worktree (E:/coding/reins-wt-w55, branch feat/w55-usage, from main 37801aa). Plan only, no code changes.

## Owner asks
- 2026-12-22: "they have the report of usage of everything ... the usage of models and stuff in 7 days, 30 days, 90 days so we can see how much tokens and usage with graphs and token counts."
- 2026-12-21: during a long turn he cannot see chat size or cost. Today both appear only when the turn ends.

## Facts found
- Every reply is saved with its tokens in ~/.reins/conversations/*.jsonl: `usage: { input, output, cacheRead, cacheWrite, reasoning, model, cost }` (822 such lines on the owner's PC: Opus 5.5 598 calls, 57.4 M cache-read tokens, $54.40 at API prices). So past usage can be charted. Check whether those lines carry a time; if not, say how a day is found (the session_log rows, the file time) and how sure that is.
- `turn_ended` rows in session_log carry only cost, and engine `usage` rows only context size. The live row is sent once per turn: packages/server/src/loop/engine.ts:764-766. Per-call usage is at 839-842.
- Costs of a subscription are API prices, not money paid. The page must say so in plain words.
- claude-opus-5-6 and claude-sonnet-5-6 came out this week and are missing from the cached catalog (~/.reins/models-dev-cache.json), so their price and window may be unknown. Find what Reins does then (cost unknown, window unknown, model picker) and plan the fix: a forced refresh of the catalog, and an unknown price shown as unknown, never 0.
- Learning passes, reviews, helpers and scheduled runs cost too. Count them, and let the owner see them apart from his own chats.
- Hermes reference, read only: C:/Users/Admin/AppData/Local/hermes/hermes-agent/apps/desktop/src/app/settings/usage/{index.tsx,aggregate.ts,load.ts}. Its page took over 4 s to load. Ours must show within 0.3 s with the owner's data; say how (a small table filled as replies are saved, plus one backfill in the background).

## The page
7, 30 and 90 days. Big totals first (tokens, cost at API prices, calls, chats). One graph per day with a clear axis and a tooltip, stacked by model. A table by model: calls, input, output, cache read, cache write, cost. Then by folder or chat, top 10, each row opens the chat. Empty and unknown states in plain words. Draw the graph with plain SVG or CSS, no new dependency. Keyboard and screen reader can reach the numbers (the table is enough).
W53 redesigns the app shell at the same time and will own the shared page parts (page header, section, card, row). Build the page body so it drops into them; until they exist use one thin local wrapper that a later one-line change replaces. Do not edit App.tsx beyond one entry.

## Live size and cost
Send size and running cost after every model call. The end-of-turn row stays the final figure. Do not add rows to the saved log for each call if a live-only event will do; say what a page reload in the middle of a turn shows. Watch the readers of the `usage` row (packages/app/src/usage.ts, settings.ts contextSize, Discord, CLI).

## Rules
- Mods stay mods; no mod name outside its folder; no kind lists (guard: packages/core/test/no-kind-branch.test.ts).
- Plain short words, "chat" not "session", no em dashes, keep CRLF. No new dependencies.
- Headless tests only. Temp homes only: never read the owner's ~/.reins in a test.
- Show no secret or message text on the page or in the new table: only numbers, model, folder, chat id.
- Tasks for parallel builders with no shared files. Each: files, exact changes, tests that fail first, done check, a measured before and after.
- List open choices with your pick; do not stop to ask.

Seen live in Hermes (E:/bench/w53/hermes-9-usage-failed.png): after 30 s its Usage page showed a raw error text above totals of 0. When Reins cannot read the numbers it says so in plain words with a Try again button, and never shows 0 for unknown.
