# W30 K4: Knowl recall card in reins ask

Built on HEAD 5c3c9c2. Nothing added, committed or stashed.

## Finding
- Knowl was already started early. `server.ts` `create` calls `memory.warm(cwd)` as soon as the chat is made, before the settings call and the message. No change needed there.
- The gap was only the wait. The card waited `memory.timeoutMs` (1.5 s) for the start, and a cold Knowl needs longer.

## Change (one file: `packages/server/src/memory.ts`)
- New constant `FIRST_MS = 8_000`.
- In `beforeTurn`, the wait for the start is `max(timeoutMs, 8 s)` when the turn is `fresh` and the main line (`owner === ''`). Every other turn keeps the 1.5 s.
- The timer for pack and recall now counts from when memory is ready, so a long start does not eat the recall time.
- Memory off, no backend, a failed or unsupported start: no extra wait (the start answers at once). A start that never answers ends at 8 s, then the message goes without the card and `late` is called, as before.
- `fresh` stays true after a late first message (session.ts `late`), so the next message may wait up to 8 s once more. Bounded, left as is.

## Tests (`memory-service.test.ts`)
- 9a (new): fake Knowl with a 3 s start, first message still gets its card, `late` not called.
- 9a2 (new): a start that never answers: the first message is not done at 7.9 s, goes out unchanged at 8 s, `late` called once.
- 9b and 10 (changed): they tested a hung or slow start on a fresh turn at 1.5 s. They now use `fresh: false` (later message), which is the case that keeps the short wait.
- Red without the change: with HEAD's `memory.ts` put back, 9a and 9a2 fail (36 others pass). Restored after.
- Green with it: memory-service and memory-folder, 46 tests. tsc and eslint clean.

## Real check (probe-k2, claude-sub, `reins ask --yes`, cost $0.0281)
- Build ok. Newest conversation file `19c59b2d...jsonl`.
- The first user message starts with `<memory from="Reins" ...>` and a Standing line: `[decision] Deploy target fly.io region nrt (Tokyo); no ORMs, raw SQL only: ...`. So the card is there now (before: "Memory is starting.").
- The agent did not call knowl_query. It had no tool calls at all and answered from the card: fly.io, nrt (Tokyo), no Prisma because of the no-ORM decision.
- The card cuts the item at the first line, and the agent said the note was cut off ("never us...") and offered to fetch the full item. It still answered right.
- Item shows under Standing, not Recalled, because a fresh chat adds the standing tier (pack) first and recall skips items already shown.

## Open
- A hung Knowl now costs a first message up to 8 s in a desktop chat too (only when the start is slow or never ends; a warm Knowl is unchanged).
- The 8 s is a code constant, not a setting.
