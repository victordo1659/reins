# W43 T3 report: skills and MCP finders

## Files changed

Source
- packages/server/src/mod-kinds/skills.ts: one kind `skills`, parts table `SKILL_PARTS = [{ key, check }]` (`paths`, `style`, `phrases`, `guidance`), at least one part, no `main`.
- packages/server/src/mod-kinds/mcp-server.ts: `mcp-source` removed. `runs: (m) => m.paths === undefined`; with `paths` it checks like a source (no code, `order`, file paths) and has no trust lines.
- packages/server/src/agents.ts (`activeStyle`), mods/kinds-view.ts (working words), templates.ts (`guidanceOf` reads `guidance.part`, `guidance.protocol`), mods/actions.ts (`skillSourcesOf`: skills mods with `paths`; `foundServers`: mcp-server mods with `paths`), skills.ts (comment).
- 11 bundled mod.json: 5 `skills-*`, `agent-style-default`, `vibe-default`, 2 `guidance-*` (part moved into `guidance: { part }`, `guidance: {}` for the general one), 2 `mcp-*`. No `version` changed.

Tests
- New: packages/server/test/w43-skills.test.ts (13 tests).
- Edited: agent-style, guidance, kinds-w33, kinds-media, mcp-hermes, skills-media, vibe.browser, m3-fix-c-guide-examples (:584), pack-mods (:26 skips any mod with no `main`), core/test/pack.ts (:64 same), core/test/no-style-literal (:31).
- mods-kind-files.test.ts (T1's file, no other W1 task edits those two rows): `skills: ['skills']`, `'mcp-server': ['mcp-server']`.

## Tests run

Before my change: w43-skills 13 of 13 failed.

After (each file alone, forks, one worker):
- w43-skills: 12 passed, 1 failed (see below)
- guards: no-kind-branch 15/15, no-style-literal 5/5, no-cli 3/3, no-emdash 1/1, no-login 13/13, no-memory-name 4/4, no-provider-name 3/3. The guard needed no allow-list change.
- agent-style 8/8, guidance 18/18, kinds-w33 14/14, kinds-media 26/26, mcp-hermes 3/3, skills-media 3/3, vibe.browser 7/7, m3-fix-c-guide-examples 23/23, pack-mods 114/114, kind-groups 2/2, mods-api 62/62
- others that name these mods: w2-pack-views, tool-ctx-w33, skills, skills-hermes, skills-mod-path, skill-save, session-helpers, questions-cards, m3-task-* (y/w/Z/4/3/2), m3-fix2-e2-n2, m3-fix-d-pack-view, m2-fix-25a-a, kinds-route, cli-import: all pass.
- tsc root and packages/app: clean. eslint on changed files: clean.

## Still failing (need the lead)

1. w43-skills "the Mods list: a finder row has no status": needs T2's change at server.ts:486-493 (`modStatus` returns nothing when the manifest has `paths`). It passes once T2 is merged. I did not touch server.ts (T2 owns it).
2. mods-loader.test.ts (T2 owns it in W1), 5 tests read the removed kinds:
   - :185 `guide` helper (`kind: 'guidance'`, `part`, `protocol` at the top): use `kind: 'skills'` with `guidance: {...}`.
   - :595 the "Known:" list in the unknown-kind words.
   - :1207-1216 `mcp-source` test: now `mcp-server` with `paths`; row kind `mcp-server`.
   - :1232 `src` helper and :1276-1280: `skill-source` becomes `skills`.
3. mods-kind-files.test.ts "the same 25 kinds are registered": the list holds `agent-style`, `guidance`, `skill-source`, `vibe`, `mcp-source`; it will be right when all merges are done (T7 or the lead).

## Done differently

- I could not read E:/bench/w43-review-out/final.txt (the read was denied), so I worked from plan section 5 only. Items 4, 6 (T3 lines) and 8 are done as written there; any T3 item that only sits in final.txt is not covered.
- `order` is checked per part, not for the whole kind: an old `agent-style` mod never needed `order` and the bundled one has none, so a look alone does not need it. Folders, words and rules still need it, as before.
- `guidance` must be an object (an empty `{}` is fine), so an old `guidance` file with no `part` or `protocol` still loads after the alias.
- Mod rows of other tests that write old kind names inline (kinds-route:64, mods-aliases) were left alone: the alias makes them load as before.
