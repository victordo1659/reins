# W49 final review

## Verdict

**Not ready to merge.** The speed work holds up in the code: one skill index, no skill reads on a message, hint and playbook match off by default (`settings.ts:53`), recall default 0 (`settings.ts:111`), no wait on a cold Knowl. Two things break owner rules: a saved setting is ignored with no word to anyone, and the memory tool goes missing on a cold first turn, also with no word. All three failing tests are test problems, not product problems.

## BLOCKING

1. **Web pins are ignored and nobody is told.** `session.ts:964-965` skips `tool:web_search` and `tool:web_fetch` every time. Yet `loader.pinned` still has them by default (`settings.ts:142-143`), the one-time merge still adds them (`settings.ts:218-228`), and the Settings box still shows them pinned (`RestoreSettings.tsx:37`).
   - What breaks: a person who pins web search never gets it pinned, and no note says why. This also adds a special case inside the loop instead of fixing the setting.
   - Smallest fix: make the `loader.pinned` default `[]`. Add a one-time step, under a new marker like `loader.webPinned`, that removes `WEB_PINS` from a saved list. Delete the skip at line 965. A pin the person adds after that is honoured.

2. **Cold first turn has no memory tool, silently.** In `mods/memory-knowl/index.ts:623-626`, a slot that is not ready returns `lastHost.get(key)`. That is an in-memory map, so it is empty after a server start or for a new folder. `loop/engine.ts:735` then sends no memory tools.
   - What breaks: recall is now off by default, so the tool is the agent's only way into memory. `reins ask` makes a chat and sends at once, so its first (often only) turn has no memory. Neither the person nor the agent is told. T2's report admits this ("the memory tools appear from the next turn").
   - Smallest fix: when the slot is not ready and there is no last list, wait for the start up to 1.5 s (the same bound the skill index uses at `server.ts:793`). If it is still not ready, log one note: "Memory is still starting. Its tools come with your next message."

## NON-BLOCKING

- `memory-knowl/guidance.md` still says "call knowl_query once before project work" and talks about "the notes recalled in the message". Recall is now off by default, so this misleads the agent. T7 left it because a test pins the exact words. Update the text and the pinned test together.
- `session.ts:957` awaits the skill index for up to 1.5 s on the first engine open in a cold folder. That is a bounded wait on the "yo" path and may be part of the 1.6 to 1.9 s. Put a `REINS_TRACE` mark around it, or start the build when the chat opens.
- `silence.stopSecs` defaults to 600 (`settings.ts:195`). That counts as a per-call safety cap, so the rule allows it. But a long compile that prints nothing gets stopped. Give the owner a Settings toggle for it.
- T7 missed its target: 8,175 tokens in the test, not half of 17,125, and nothing was measured on the owner's PC. Most of what is left is the owner's own files and `loop/tools.ts`.
- T9 left these gaps (its report says so): no row when Knowl dies, no row when an MCP server dies while idle, and nothing for failed scheduled jobs, parallel tasks or playbook steps.
- F1: the first palette open on a cold, huge skill tree still blocks once (sync fallback).

## The three failures

**1. server.test.ts heartbeat test**
- Cause: T9 changed the `: heartbeat` comment to `event: beat` (`server.ts:2115`), on purpose.
- I checked who still waits for the old comment. The CLI reads only blocks that start with `data: ` (`cli-host.ts:62`), so it ignores both forms. The app listens for `beat` (`App.tsx:180`). Discord does not read `/api/stream` at all; its own gateway heartbeat is a separate thing. Nothing else reads `/api/stream`.
- Fix: delete `server.test.ts:446-452`. `stall-beat.test.ts:33-38` already checks the named beat.

**2. cli-ask-run.test.ts "one Ctrl-C during the follow"**
- Cause: the test races. It presses Ctrl-C as soon as the follow arms (`r.armed() >= 2`, line 93). The follow arms only after the parent chat's turn ends and the CLI's `GET /api/state` returns (`cli/ask.ts:181-185`).
  - All three tasks printed "Getting the folder ready", so the press landed during their `git merge --ff-only` step. `installIn` then threw `JobCancelled` (`parallel-run.ts:229`), which prints "Stopped before it started."
  - On main, that path was slower, so the tasks had already begun when the press came. It was slower because of F1 and T1. Before F1, every `findCtx()` in the parent's `reins_load` / `reins_call` (`session.ts:2662`, `:2677`) rescanned and re-read every SKILL.md. Before T1, `/api/state` read the secrets and login files per provider per chat.
- Is it a real slowdown for the owner? No. The parent chat got faster; task start did not get slower. No W49 report lists `parallel-run.ts`, `parallel-wave.ts` or `job-queue.ts` as changed. A stop during the folder step is handled correctly.
- Not proven by a run. To confirm: `git bisect` between 2988337 and the T7 merge with this one test, or put a 1 s sleep before `r.press()`, which should pass.
- Fix (test only): before pressing, wait until the tasks have really started, for example `await until(() => TASKS.filter((t) => f.fake.requests.some((q) => JSON.stringify(q.body).includes(t.prompt))).length >= 2, 60_000)`.

**3. skills-index.test.ts loop-wait check (762 ms under 2 lanes)**
- Not sound. The test and the server share one process. The ping (line 85) measures a full HTTP round trip, which includes CPU sharing with the other lane, GC, sqlite writes and the test's own fs spies. So it measures machine load. F1's own report says it never failed before the fix (56 ms before, 50 ms after). The read counts (lines 83-84) are the real proof.
- Fix: drop the 150 ms assertion. If a guard is wanted, use T9's `watchLoop({ limitMs: 1000 })` and expect no stall. That is the same mechanism and the same 1 s rule as the server's stall log.

