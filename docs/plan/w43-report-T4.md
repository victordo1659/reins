# W43 T4 report: test

## Files changed
- packages/server/src/mod-kinds/test.ts: one kind `test` (label "Playbook tests"). Code (`main`, `provides.conditions`) or data (`detect`); both is refused, neither is refused. Data mods are recorded as before, code mods also record their `cond-view`.
- packages/server/src/mod-kinds/step.ts: `after: ['test', 'card']`.
- packages/server/src/mods/loader.ts: door `registerCondition.kind` is `'test'`.
- packages/server/src/templates.ts: `checkModsOf` takes `test` mods that have `detect`.
- packages/server/src/drive.ts: `kindVersions` takes mods whose manifest has `provides.kinds`, `steps`, `conditions` or `cards` (no kind names).
- 11 `cond-*` and 4 `check-*` mod.json: `"kind": "test"` only (bytes otherwise the same, no `version` change).
- Tests: new packages/server/test/w43-test.test.ts (14 tests); m3-fix-c-guide-examples (:580 `kind === 'test'` and `cond-` folder, 11).
- Tests changed because they read the old kind (not in the plan list): m3-task-w-moves, mods-kind-files, mods-loader (Known list, T2's file), toy-ask (words), templates (`validate('test', ...)` and the "not both" words), kind-groups (`> 20` to `> 15`, 20 kinds is all there is now), pack-mods (:83), m2-fix-25a-a, tool-mods (words "test mod"), toy-block, toy-block-import (T6's files; only condition lines).
- Not changed: types.ts, questions/index.ts, actions.ts, shared.ts, guard test and allow.json (section 5 item 2: `provides.conditions` stays, so nothing to move; the guard passed as is).

## Tests (before the change, w43-test.test.ts: 9 of 14 failed)
After: w43-test 14/14; pack-loader 34; questions-cards 45 (no edit needed, it reads `provides` keys); toy-ask 22; m3-fix-d-summary 11; m3-fix-d-absent 12; templates 15; m3-fix-c-guide-examples 23; m3-task-w-moves 24; check 19; mods-loader 110; mods-api 62; mods-kind-files 3; kind-groups 2; mods-aliases 21; drive 39; m3-fix-d-share 17; pack-customize 25; m3-fix-b-customize 5; w2-pack-views 5; kinds-route 19; mods-import 111; mods-envelope 53; server-seams 11; session-points 27; toy-block 61; toy-block-import 32; toy-block-hostile 24; pack-mods 114; m2-fix-25a-a 57; tool-mods 24; cli-registry 10; no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3, no-style-literal 5, no-kind-branch 15.
Failed before my edits, fixed here: toy-ask 1, mods-loader 1, templates 2, m3-task-w-moves 2, mods-kind-files 2, kind-groups 2, pack-mods 11, m2-fix-25a-a 1, tool-mods 1, toy-block 4, toy-block-import 2.
Still failing, not mine: packages/core/test/setup-pack.test.ts "a pack mod with no numeric order, no main..." (1). core/test/pack.ts:64 now skips any mod with no `main` (T3's change), so the `main: undefined` case no longer throws. Needs a fix by T3 or the lead.
toy-block-import crashed once with "Channel closed" (worker IPC) and passed on the rerun.
tsc (root and packages/app) clean; eslint on changed files clean.

## Done differently
- `provides.conditions` kept (section 5 item 2), so drive.ts checks `conditions`, not `tests`.
- `test` is `startOnly` (a condition was, a check was not). A data `detect` test now also applies after a restart, not live. Kept as the plan has it; no loader change for it.
- Problem words changed: a code test with no `main` now says "a test needs code (`main` with `provides.conditions`) or `detect` rules." The door words say "test mod".
- /api/kinds and `reins check` are unchanged in output (checked in w43-test).
