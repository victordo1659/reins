# W40 T6 report: routes, `/learned`, one Undo path

## Changed
- `packages/server/src/server.ts`:
  - `GET /api/learned?limit=50` and `POST /api/learned/<id>/undo` (409 with the words).
  - Session action `learned { code }`, with `undoLearned` and `learnedCommand` beside `chatRow`.
  - A chat skill line with `learn` undoes through `undoChange`. Lines without it keep the old path.
  - A command whose call is `message` passes its name to `s.message` (through `ctx.command`, so the body's `tags` and `skills` are kept).
  - The four `learn.*` keys joined `RESTORE_KEYS`.
- `packages/server/src/mods/learn/mod.json` (new): `/learned`.
- `packages/server/test/learned-routes.test.ts`, `discord-learned.test.ts` (new).
- `packages/server/test/restore-routes.test.ts:176`: the pinned key list got the four `learn.*` keys (not named by the plan).

## For T7: Learning settings
- Read: `GET /api/restore/settings` answers `'learn.on'`, `'learn.dayMax'`, `'learn.dayPasses'`, `'learn.dayUsd'` among its keys.
- Write: `PUT /api/restore/settings` with `{ "key": "learn.dayMax", "value": 5 }`. A bad value gives 400 `learn.dayMax does not take that value.`
- Not `PUT /api/memory/settings`, which the plan's T7 test line points at.

## Tests
- `learned-routes.test.ts` 11 and `discord-learned.test.ts` 1: all pass. 11 were red before the change; the guard (a line without `learn`) passed before and after.
- `restore-routes.test.ts` with the two above: 29 pass.
- Also run: skill-undo, palette, discord-commands, m3-fix-c-guide-examples, mods-loader, mods-api, channel-host-extras, channel-server, pack-customize, memory-routes, restore-routes, mods-firstrun, loader-real, server, skills-media. 367 pass, 12 skipped, 1 failed (the key list above, since fixed).
- `tsc --noEmit -p .` and eslint on the changed files: clean.
- vitest ran with `--pool=forks --maxWorkers=1`, as the build brief says.

## Left
- `undoChange` (`learn-log.ts`, T2) builds `Undone: <what>.`, so a rule that ends in a period reads `..."Use pnpm, not npm.".`. `undone()` in `learn-words.ts` already handles this. A one-line fix in `learn-log.ts`, not touched here.
- `/learned` was not tried on a live Discord.
