# W40 fix round (after the final review)

Branch feat/w40-self in E:/coding/reins-wt-w40, head 1bd54fa. Read the final review E:/bench/w40-final-out/final.txt fully, then make exactly these fixes. Sonnet medium, one session. You are the only builder. Do not commit, push, or run npm ci/install. Plain short words in user-facing strings, no em dashes. Never read a home folder, `.env`, auth files or tokens.

Fixes (write each test first and see it fail where the item says "test"):
1. BLOCKING: `learnIfDue` (session.ts ~2531) returns early when `reviewHold || reviewOff`, so `reins ask` (held) and `--no-review` never start or wait for a learn pass. `learnNow` stays as is. Test: a held chat whose message has a rule phrase gets `running: false` from `/review` (or `reviewNow()` false) and no learn engine call; a `reviewOff` chat the same.
2. A Reins message sent as a steer (`message()` busy path, session.ts ~1950, `by: 'reins'`) must carry `by` on its `card_queued` row, and `ownerText` (learn-signals.ts) skips cards with `by`. Test in learn-signals.test.ts.
3. A command mod's `card` call sets `command` on the session call the same way `message` does (server.ts ~239), so a command steer card is marked. Test where the existing command tests live.
4. A Stop from `stopChat` (tool mod, session.ts ~2155) is marked (`by: 'tool'` or similar on its row) and does not fire F1. Test.
5. Unpriced `small`: pass `maxUsd` only when the picked model has a known price (session.ts ~2383 `capped`); an unpriced model is limited by `learn.dayPasses` only. Test.
6. A hanging learn model: `learnQuiet` gives up after 60 s (a `learnTimeoutMs` dep for tests, default 60000), interrupts the engine, logs the failure note once, and frees the review slot. Test with a never-resolving fake.
7. Skill Undo route (server.ts ~1887): when `undoChange` answers "There is no such change." fall back to the old skill undo path. Test.
8. `findByCode` with two ids sharing the shown code: the words say "Two changes start with that code. Use more of it." (learn-words.ts), not "no change". Test.
9. The "Use the Memory page" words for a change that cannot be undone anywhere: say "Reins cannot undo this one." when the Memory page cannot either (skill with no undo). Keep the Knowl case as it is.
10. Rule word-overlap check (learn-pass.ts ~83): ignore common English words (a short fixed list: that, with, from, this, have, will, your, they, them, then, than, when, what, just, like, also, into, only, some, more, make, does, done, been, were, here, there, about, should, would, could) before matching. Test that a rule sharing only "that" is refused.
11. Cleanup: delete `learnedElsewhere` and its test (the fallback is not built); export `when` from learn-words.ts and use it in LearnedList.tsx instead of `learnedWhen`; export `same` from memory-files.ts and use it in learn-log.ts; un-export `HELD` if unused elsewhere.
12. Tests: fix "close clears the timer" so it fails without `clearTimeout` (or label it a guard test in a comment); drop the `git show HEAD` comparison in review-lessons.test.ts.
13. README (packages/server/src/mods/README.md, "What Reins learns"): two lines: every user on the Discord allow list is read as the owner; a `bgreview` role mapped to a strong model is used for learning too.

Then run every test file you touched or that covers touched code: session-learn, session-learn-when, session-learn-log, learn-*, learned-routes, discord-learned, learn-e2e, session-review, session, server, restore-routes, settings, channel-server, and app learned.test.ts, with `CI=1 node node_modules/vitest/vitest.mjs run <file> --pool=forks --maxWorkers=1`; `node node_modules/typescript/bin/tsc --noEmit -p .` and `-p packages/app`; eslint on changed files. End with files changed, each fix with its test and red/green, and anything not done.
