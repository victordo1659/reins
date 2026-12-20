**Verdict: build after fixes.** The plan has the right problems, and most of its file:line facts hold. But the "yo" fix (T2) leaves two memory waits before the model call in place, the early recall reads its `fresh` flag before it is set, pending rows can get stuck forever, and three tasks are missing files they must edit.

## BLOCKING

1. **"yo" still waits on Knowl before the model call** (checked in code). Every engine turn awaits `h.hostConfig('reins')` (`loop/engine.ts:721`). That calls `ready(scope)` (`mods/memory-knowl/index.ts:615`), which can wait up to `ROUTE_MS` 10 s (`memory.ts:527`). The plan lists this path in P1 but never fixes it, so a cold Knowl still holds "yo" even with the chatter skip.
   *Fix:* add to T2 (it also needs `mods/memory-knowl/index.ts` and `loop/engine.ts` in its file table). When the slot is not `ready`, `hostConfig` answers at once with the last tool list it gave, or with none, and never waits. Add a trace mark around it and a test: Knowl still starting, the request goes out within 100 ms.

2. **The model switch drops the warm engine and nothing warms it again** (checked in code). `applySwitch` calls `dropEngine()` (`session.ts:701`). Only `warmOne` and `s.warm()` (`server.ts:418`, `session.ts:1094`) reopen an engine, and nothing calls them after a switch. The plan names this as the cause of the 3.2 s gap but has no fix for it.
   *Fix:* in T2, `applySwitch` calls `warm()` after `dropEngine()`. `warm()` already skips a busy chat, a fenced chat and a provider that needs consent. Add a test: switch on an idle chat, then the engine opens with no message sent.

3. **The early recall reads `memFresh` before `openEngine` sets it** (checked in code). `openEngine` sets `memFresh = !sid` (`session.ts:1003`), and a compaction sets it back to true (`session.ts:1336`). If recall starts before `ensureEngine` (`session.ts:1291`), it uses the old value. After a compaction, or on a brand new engine, the standing tier is then lost.
   *Fix:* decide fresh before starting the recall: `live ? memFresh : !engineSessionId`. If a compaction then runs (`pre`), call `withMemory` once more with `fresh: true` after it, as the code does today. Add a T2 test for "compaction, then the standing tier is still sent".

4. **The early recall logs and marks notes for a message that is never sent** (checked in code). The UserPromptSubmit hook (`session.ts:1325-1332`) can block or stop the turn after the recall has started. `beforeTurn` would still log the row, fill `shown` and call `recordUse` (`memory.ts:476-487`).
   *Fix:* on every `notSent` path, abort the early recall's controller. The existing check at `memory.ts:474` then drops it. Add a T2 test: a hook blocks, so there is no memory row and the next message still recalls the same notes.

5. **The chatter skip has no way to keep `memFresh`** (checked in code). The caller clears `memFresh` before calling (`session.ts:1338`), and the only way back is the `late` callback.
   *Fix:* the skip in `beforeTurn` calls `t.late?.()` and returns before `shown.delete` (`memory.ts:432`). Write that into the T2 steps.

6. **A pending row never clears when Send is pressed during a reply** (checked in code). While the chat is busy, a message becomes a steer. It logs `card_queued`, not a user `message` row (`session.ts:1962-1966`, `1513`), and the steer text can be prefixed with skill lines. The plan's pending row only clears on a user `message` row and has no time cap, so it stays forever. Tags take another path (`tagged`, `session.ts:1960`), and I did not check what that path logs.
   *Fix:* the pending row also clears on the first `card_queued` row after `after`, and when the post answers OK and the turn ends. Add T3 tests for a send while busy and a send with tags.

7. **T3 is missing `Composer.tsx`** (checked in code). The real send is `Composer.tsx:227`, and `onSend?.()` (`Composer.tsx:226`) passes no text or media.
   *Fix:* add `packages/app/src/Composer.tsx` to the T3 table, with `onSend(body, media)`. No other wave 1 task touches it.

8. **T5 is missing `CommandBox.tsx`** (checked in code). The search hits are drawn by `CommandBox` (`App.tsx:707`), a box that sits over the panes.
   *Fix:* add `packages/app/src/CommandBox.tsx` to T5. The box closes when a drag starts, so the drop reaches the panes.

9. **T2 has no file for the `request sent` and `first byte` trace marks** (checked in code). Both happen inside `loop/engine.ts`, which T2 does not list. T7 edits it only in wave 2, so adding it to T2 causes no collision.

10. **The P2 and P3 root causes do not fit the plan's own data** (checked in code; the cause itself is not confirmed).
    * **P2:** "Thinking 17 s" can only show after the 10 s `sent` timer has run out (`Chat.tsx:144`). Then it needs `f.pending` (`feed.ts:366`) or a knot's working line, and both need rows that have already arrived. `f.pending` even requires the user `message` row to be the last piece. So rows did reach the app, and a 1 to 3 s block does not explain 20 s.
    * **P3:** the 7 posts were handled in 0.36 s, so the event loop was free at that moment.
    * *Fix:* before writing code, T3 replays chat 6b2af661417a's rows into `reduceAll` and `feed()` in a test and records what was drawn, then states the real cause. The optimistic row and the wanted value still ship either way.

## Non-blocking

* **Where the 168 skills live is unclear** (checked in code). `skills-hermes` is `"read": false` (`mods/skills-hermes/mod.json:9`), and `findSkills` scans a source that is not read only for Browse (`skills.ts:157-171`). A turn's scan (`server.ts:775`) and the palette's (`server.ts:1306`) never read Hermes. The P1c gain is only real if the skills were copied into `~/.reins/skills`. The T1 test must put its 168 folders in a source that is read, and the CPU profile decides what gets fixed.
* **Two small line refs are off** (checked in code). The skill scan is `skills.ts:134-151`, not 127-143. `ROUTE_MS` is set at `memory.ts:102`; 527 is where it is used.
* **Another memory wait to put in the trace** (from reading only). `openEngine` awaits `files.move`, which reaches `memory.storeOf` and `peek` (`server.ts:685-689`) when the folder has no project memory file yet.
* **First real message on a cold Knowl** (checked in code). It still waits up to `FIRST_MS` 15 s (`memory.ts:104`). That was the owner's earlier choice, but the plan should say so out loud next to the under 3 s target.
* **Builder steps the plan does not name:**
  * Name `no-emdash.test.ts` beside "plain words".
  * Name `no-memory-name.test.ts`: `memory.ts` and `rows/memory.tsx` are on its list, so no backend name and no quoted category words. The trace text must not say the backend's name.
  * T6 uses `--s*` tokens for sizes and passes `tokens.test.ts`. The 8 px value is on the grid, so it is allowed.
  * The redacted-key case appears only in the Risks table. Put it in T3's numbered tests.
* **Mods rule** (from reading only). The brief says every feature is a mod. `memory-chatter.json` and the new folder listing are core files, so the plan should say why.
* **T7's test** cannot fail today until the budget is written after step 1. Say that in the plan.
* **Waves and speed** (checked against the plan's tables).
  * After adding `Composer.tsx` to T3 and `CommandBox.tsx` to T5, no two tasks share a file in either wave. Wave 1: T1 `server.ts`, T2 `session.ts`, T5 `App.tsx`. Wave 2: T4 `server.ts`/`App.tsx`, T7 `session.ts`.
  * No fix adds a model call.
  * The restore point is still asked for only by hooks and tools (`session.ts:1324`, `986`).