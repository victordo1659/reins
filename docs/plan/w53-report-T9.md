# W53 T9 report: chat feed (S2, S3, S5 app half, S6, S7)

## For the lead at the merge

1. Add these two lines to `packages/core/test/no-kind-branch.allow.json` (word `done`). Until then `no-kind-branch.test.ts` is red on them, and only on them.

```
done in packages/app/src/feed.ts: export const isOpen = (k: Knot, choice: boolean | undefined): boolean => k.asking || (k.type === 'turn' ? k.state !== 'done' || choice === true : choice ?? KNOT[k.state].open);
done in packages/app/src/FeedView.tsx: const parts = k.state === 'done' ? turnParts(k, ctx.sess.calls) : undefined;
```

2. `Chat.tsx` belongs to T10 and I changed it (the search-hit effect only). See "Done differently".
3. The browser test runs rewrote five PNGs in `docs/plan/w50-shots/`. I did not restore them; leave them out of the commit. The two `w53-*-brief.md` changes were there before I started.

## What changed

- **S2, short words.** The feed row says "Read src/cart.ts", "Search discount", "List *.ts", "Run npm test", "Edit x.ts", "Write x.ts", "Fetch <url>". The table is keyed by working state (`feedGroups.ts`), with Grep and Glob told apart, as the icons already do. Paths are relative to the chat folder; a path outside it shows its last part. The full words stay in the row's `title`, the input stays in Details, question cards are unchanged. A tool with no state loses only "Use the tool " ("knowl_query: rules"). "How the AI reasoned" is now "Reasoning".
- **S3.** Your messages (and the "Sending" copy) sit on the right, at most 80% of the column. Copy, Edit and Resend moved under the bubble, so they do not cover a short message.
- **S5, app half.** Only the new label. Reasoning was already open while newest and folded after.
- **S6.** Neighbouring reasoning, reads and searches become one row, "Worked: 12 reads, 8 searches, 4 s". It is open while it is the newest thing in a running turn. A failed, stopped, refused or person-answered call, or shown media, breaks the group. One row alone is not packed.
- **S7.** A done turn that used tools shows one button, "Worked for 1m 02s, 7 steps, $0.0200, 2 failed", then what must stay (questions, notes, errors, shown media) and the answer. With no text after the last tool call, the last text stays visible. Running, stopped and failed turns stay open. Focus moves to the button when the fold takes the focused row away.
- `scripts/feed-perf.mjs` also opens the new fold in its "expanded" pass.

Files: new `feedGroups.ts` and `test/feed-groups.test.ts`; changed `feed.ts`, `FeedView.tsx`, `rows/engine.tsx`, `chat.css`, `Chat.tsx`. `rows/message.tsx` and `runState.ts` needed no change.

## Tests

Seen failing first: the new `feed-groups.test.ts` (module missing), and one case each in `feed` (isOpen), `registry`, `plainWords` and `subagentRows`. The browser test edits were made after the code; `chat-search` failed for a real reason (below).

Unit, all pass: feed-groups 16, feed 50, feedThinking 5, registry 21, seams 11, plainWords 15, subagentRows 4, find 3, elapsed 3, liveLog 11, state 29, stateMedia 2, agents 26, tokens 54.
`no-kind-branch`: 28 pass, 2 fail (the two lines above, counted once in each of its two projects).

Browser, headless, all pass in their last run: chat-look 1, plain-words 1, smoke 3, chat-search 1, send-indicator 1, chat-actions 7, first-day-app 5, live 1, growth-chat 1, horse 1, media 1, question-media 1, mcp 1, palette 1, chatgpt-sub 2, job-card 1, composer-look 1, start-panel 5, usage 2, background-chip 4, link 3, vibe 7, split 2, split-f1 3, sidebar 1, scroll 2, menus 1, chat-cap 1, canvas-chips 3, agents 1, and in `packages/app/test`: tool-media 3, media-actions 4, read-aloud 9.
Most of these ran before the last small edit in `turnParts` (two ES2023 calls the type check refused). After it: the first seven unit files above, chat-look, plain-words, chat-search and smoke again.
`smoke` failed once at the playbook editor header (line 218) and passed on the next runs.

Both type checks pass. eslint passes on the changed files.

Updated because a finished turn now folds: `plain-words`, `smoke`, `media`, `mcp`, `chatgpt-sub` (they press the button first). `chat-look` also checks the packed row and the right-hand bubble. `chat-search` has a new step: a hit among folded work.

## feed-perf, before and after

| turns, state | nodes | heap MB | ms per key | scroll ms | resize ms |
|---|---|---|---|---|---|
| 50 closed | 3342 to 2380 | 15.5 to 10.2 | 32.2 to 33.1 | 16.6 to 16.6 | 63 to 50 |
| 50 open | 4230 to 4193 | 16.1 to 16.7 | 32.8 to 32.7 | 17.0 to 16.6 | 75 to 74 |
| 200 closed | 12566 to 8822 | 26.7 to 16.2 | 32.1 to 32.9 | 38.9 to 16.6 | 182 to 46 |
| 200 open | 16022 to 15878 | 29.5 to 23.4 | 32.7 to 33.1 | 36.9 to 16.7 | 249 to 86 |

Nothing is slower by more than 10%. The script does not exit after its last line (it did so before my change too); I stopped the process by hand.

## Done differently or not done

- **Search hits.** `Chat.tsx` scrolled to the row one frame after asking the fold to open, and the row was not drawn yet, so the hit got no focus. The jump now runs in a second effect that starts once the row is in the page.
- **S5 "same `part` draws once"** is not done: T11 was dropped, so no row carries `part`.
- The plan says the input path becomes its last part; the lead fixes say relative to the chat folder. I did relative inside, last part outside.
- `smoke` now looks for the Worked button where the plan named line 124; the "Reply 1 · done" heading there is from a turn with no tools and still exists.
- I did not open the Hermes images: reading `E:/bench/w53` was not permitted.
- The new files were written with LF; git turns them to the repository's endings on commit.
