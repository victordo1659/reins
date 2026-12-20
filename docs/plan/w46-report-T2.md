# W46 T2 report: the `chat-search` mod

## Files changed
- `packages/server/src/mods/chat-search/mod.json` (new)
- `packages/server/src/mods/chat-search/index.ts` (new): `GET /api/search?q=`; `snippetOf` is exported.
- `packages/server/test/chat-search.test.ts` (new)
- `docs/plan/w46-report-T2.md` (this file)

No app code, no allow-list change (the guard passed as it was).

## Tests run
- `chat-search.test.ts`: 10 passed. Cases: newest first with who, seq, title; tool_call and command_output not hits; short, long and key queries 400, POST and sub-path 404; a key saved later shows hidden; 3 per chat and 30 in all; one-line snippet with dots; `at` right on text whose lower case changes length; deleted chat; cost (20,000 small rows plus 2,000 rows of 100 KB, under 1,500 ms, `readLog` never called); mod switched off gives 404.
- `mods-loader.test.ts` 110 passed; `mod-routes.test.ts` 14 passed.
- Guards: `no-kind-branch` (core and server) 30, `no-style-literal` 10, `no-cli` 3, `no-emdash` 1, `no-login` 13, `no-memory-name` 4, `no-provider-name` 3; `packages/app/test/tokens.test.ts` 51. All passed.
- After `npm run build`, with `--pool=threads`: `firstrun.browser` 3 passed, `mcp.browser` 1 passed.
- `tsc --noEmit` for `.` and `packages/app` clean; eslint clean on the new files.
- All app tests were not run: no app code changed.

## Done differently
- I wrote the mod before the first test run, so I did not see the new tests fail. Without the mod there is no `/api/search`, so each test would hit a 404.
- The review's non-blocking items for T2 are in: the 2,000 big `tool_result` rows in the cost test, `at` found in the original text (a case-insensitive regex on it, not on a lower-cased copy), and the `mod.json` shape copied from `fetch`.
- The Mods page shows this mod under the tool group's label "Agent tools" (`tool.ts:7`), though it adds no agent tools. Accepted, as the review allows.
- The error body is `{ error: '...' }`, the shape core routes use.
