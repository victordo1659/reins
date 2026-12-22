# W59 plan brief: the small leftovers

Write docs/plan/w59-plan.md in this worktree (E:/coding/reins-wt-w59, branch feat/w59-leftovers, from main). Plan only, no code changes. Keep it small: check each point in the code first with file:line, and drop what is already there.

1. **Limits in one place.** Reins has no limits unless the person sets one. List every limit a person can set today (cost, time, turns, helpers, jobs, parallel, fix rounds) and where. Then one Settings section, "Limits", that shows and changes the ones that already exist, each empty by default with the word "None". No new kinds of limit, no new defaults.
2. **Several windows.** What works today with two windows of the same Reins (browser and desktop app), and what goes wrong: which chat is open, drafts, notifications twice, needs-you, layout saved over each other. The smallest changes that make "open this chat in a new window" work in both.
3. **`--no-app`.** A way to start only the server, without opening a browser or window, if there is none. Check `reins serve` and the desktop app first and say what already does this.
4. **Live chat size and cost.** After every model call the open chat shows its size and cost, without waiting for the turn to end. W55 may have done part: say what is missing.
5. **Two known faults from W57:** an open "Earlier version" builds its feed again on every draw (FeedView.tsx); and with split panes in a small window only one pane shows, but App.tsx counts all as on screen, so the Inbox count leaves out a hidden chat.
6. **The start of a chat is still about 17,000 tokens** on the owner's PC ("yo" before W58 17,063, after 16,989). W58's table explains about 11,750 at an assumed 250 MCP tools. Plan a small dev script the lead can run on the owner's PC that prints sizes per part of the real first request and never any text of it, so the next cut goes for the right part.

## Rules
- Mods stay mods; no mod name outside its folder; no kind lists (guard: packages/core/test/no-kind-branch.test.ts). No new default limits. No new dependencies.
- Headless tests, temp homes, never a real window, never the owner's running server or home (do not read ~/.reins). Plain short words, no em dashes, keep CRLF.
- Look: big, round, clean, few things per page; use the shared parts (Card, PageSection, ListRow, Empty).
- Tasks for at most three parallel builders with no shared files: files, exact changes, tests that fail first, done check.
- List open choices with your pick; do not stop to ask.
