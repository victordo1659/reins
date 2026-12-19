# W43 T1 report

Kinds split into one file per final kind. Code moved only; no behavior change.

## Files changed

- packages/server/src/mods/kinds.ts: now only imports of the kind files (in the order from the plan) and re-exports (`ROW_CLASSES`, `kindIds`, `kindOf`, `kindsInOrder`, `registerKind`, `runsOf`, `cap`, `HOLDERS`, `LOOKS_LIKE_KEY`, `MAX_PROBLEMS`, `show`, `HOOK_EVENTS`, `ROLE_USES`).
- packages/server/src/mod-kinds/ (new, per section 5 item 1, not `mods/kinds/`): `registry.ts`, `shared.ts`, `provider.ts`, `test.ts`, `step.ts`, `skills.ts`, `mcp-server.ts`, `runner.ts`, `memory.ts`, `tool.ts`, `scheduler.ts`, `template.ts`, `command.ts`, `hook.ts`, `search.ts`, `media.ts`, `delivery.ts`, `goal.ts`, `roles.ts`, `channel.ts`.
- packages/server/test/mods-kind-files.test.ts (new).
- packages/server/test/kind-groups.test.ts: section 5 item 5 (`TABLE` has old and new ids; each served kind must equal `TABLE[k]`; length over 20 checked).
- packages/core/test/no-kind-branch.allow.json: lines follow the moved code.
- packages/server/test/no-provider-name.test.ts: not in T1's list, see below.

## Tests run

- mods-kind-files.test.ts: before the move 2 failed, 1 passed (the 25-id pin). After: 3 passed.
- kind-groups 2, mods-loader 110, mods-api 62, kinds-w32 51, toy-block 61, toy-block-hostile 24, toy-block-import 32, runner-kind 7, tool-mods 24, agent-style 8, guidance 18, templates 15: all passed.
- Extra readers of the kinds: kinds-media 26, kinds-route 19, kinds-w33 14, kinds-w34 19, m3-task-3-pin 2, m3-task-w-pin 2, mod-triggers 16, media-bundled 5, channel-server 23, questions-cards 45: all passed.
- Guards: core no-kind-branch 15 (after the allow list change), core no-style-literal 5, server no-cli 3, no-emdash 1, no-login 13, no-memory-name 4, no-provider-name 3 (1 failed before my fix, see below): all pass.
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the changed files: clean.

## Done differently, and why

- `no-provider-name.test.ts` failed after the move: it lets only `src/mods/` name a provider, and kinds.ts (it names Claude paths) was in there. I made it skip `src/mod-kinds/` the same way. No other task in W0 owns this file as far as I can see. Later tasks should know that `mod-kinds/` is exempt.
- The allow-sync helper missed three lines (the guard output wraps long lines), so I moved those three entries in the allow list by hand: the two `provider` lines and the `speech:` line.
- Shared helpers (`toolProblems`, `namedViewProblems`, `recordWith`, `sourcePaths`, `urlProblem`, `badHole`, `listProblem` stays in media) sit in `shared.ts`, with `export` added. `argsProblem` stays in search.ts and `listProblem` in media.ts, since one kind uses each.
- Kind order in the Mods page: check now comes after condition, block after card, as the plan says; the Mods page order also moves for `block` and `skill-source` (the review notes this), because kinds register file by file.
